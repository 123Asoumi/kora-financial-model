//! Le système d'animation de KORA : courbes, entrées, boucles et gestes de la mascotte.
use kora_dev::mouvement::{self, duree, Etat, Geste, RESSORT, VA_ET_VIENT};

#[test]
fn la_courbe_ressort_part_vite_et_arrive_doucement() {
    assert_eq!(RESSORT.en(0.0), 0.0);
    assert_eq!(RESSORT.en(1.0), 1.0);
    // départ vif : à mi-temps, l'élément a déjà fait l'essentiel du chemin
    assert!(RESSORT.en(0.5) > 0.85, "{}", RESSORT.en(0.5));
    // la courbe ne recule jamais
    let mut avant = 0.0;
    for k in 0..=100 {
        let v = RESSORT.en(k as f32 / 100.0);
        assert!(v + 1e-4 >= avant, "recule en {k}");
        avant = v;
    }
    // ease-in-out est symétrique
    assert!((VA_ET_VIENT.en(0.5) - 0.5).abs() < 1e-3);
}

#[test]
fn un_message_monte_puis_se_pose() {
    let debut = mouvement::monte(0.0, duree::MONTE, 12.0);
    assert_eq!(debut.opacite, 0.0);
    assert!((debut.dy - 12.0).abs() < 1e-4);
    assert_eq!(mouvement::monte(duree::MONTE, duree::MONTE, 12.0), Etat::REPOS);
    assert_eq!(mouvement::monte(10.0, duree::MONTE, 12.0), Etat::REPOS);
    let glisse = mouvement::glisse(0.0, duree::GLISSE, 40.0);
    assert!((glisse.dx - 40.0).abs() < 1e-4 && glisse.dy == 0.0);
}

#[test]
fn les_boucles_suivent_le_web() {
    // les points : au repos à 0,3, au sommet à 30 % du cycle (1,2 s), 4 px plus haut
    let repos = mouvement::point_qui_tape(0.0, 0);
    assert!((repos.opacite - 0.3).abs() < 1e-3);
    let sommet = mouvement::point_qui_tape(0.36, 0);
    assert!((sommet.opacite - 1.0).abs() < 1e-3 && (sommet.dy + 4.0).abs() < 1e-3);
    // le deuxième point a 0,15 s de retard
    assert_eq!(mouvement::point_qui_tape(0.51, 1), mouvement::point_qui_tape(0.36, 0));
    // le pouls : 1,6 fois plus gros et pâle à mi-chemin
    let p = mouvement::pouls(0.5);
    assert!((p.echelle - 1.6).abs() < 1e-3 && (p.opacite - 0.45).abs() < 1e-3);
    // la roue fait un tour en 0,7 s
    assert!(mouvement::tourne(0.0).abs() < 1e-4);
    assert!((mouvement::tourne(0.35) - std::f32::consts::PI).abs() < 1e-3);
}

#[test]
fn la_mascotte_fait_ses_gestes_sans_s_emballer() {
    let mut vus = std::collections::HashSet::new();
    let mut t = 0.0f32;
    while t < 600.0 {
        let (g, p, cote) = mouvement::geste(t);
        assert!((0.0..=1.0).contains(&p));
        assert!(cote == 1.0 || cote == -1.0);
        vus.insert(format!("{g:?}"));
        let pose = mouvement::pose_mascotte(t, 64.0);
        // des gestes discrets : jamais plus de quelques pixels ni de 0,15 radian
        assert!(pose.dx.abs() < 4.0 && pose.dy.abs() < 8.0 && pose.angle.abs() < 0.15, "{t} {pose:?}");
        t += 0.05;
    }
    for g in [Geste::Regarde, Geste::Penche, Geste::Saute] {
        assert!(vus.contains(&format!("{g:?}")), "{g:?} jamais vu");
    }
    // reproductible : le même instant donne la même pose
    assert_eq!(mouvement::pose_mascotte(123.4, 64.0), mouvement::pose_mascotte(123.4, 64.0));
}
