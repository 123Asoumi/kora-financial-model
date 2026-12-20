use kora_dev::projet::{dossier_lourd, enfants, fichier_du_resume, langage, Etat, Onglet};
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

/// Change le fichier et sa date, pour que le changement se voie même sur un disque à la seconde près.
fn ecrire_plus_tard(chemin: &Path, texte: &str) {
    fs::write(chemin, texte).unwrap();
    let f = fs::File::options().write(true).open(chemin).unwrap();
    f.set_modified(SystemTime::now() + Duration::from_secs(5)).unwrap();
}

#[test]
fn l_arbre_met_les_dossiers_d_abord() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("b.rs"), "").unwrap();
    fs::write(d.path().join("A.txt"), "").unwrap();
    fs::create_dir(d.path().join("src")).unwrap();
    fs::create_dir(d.path().join("Docs")).unwrap();
    let noms: Vec<_> = enfants(d.path()).into_iter().map(|e| (e.nom, e.dossier)).collect();
    assert_eq!(
        noms,
        vec![("Docs".into(), true), ("src".into(), true), ("A.txt".into(), false), ("b.rs".into(), false)]
    );
    assert!(enfants(&d.path().join("absent")).is_empty());
    assert!(dossier_lourd("node_modules") && dossier_lourd(".git") && !dossier_lourd("src"));
}

#[test]
fn le_langage_vient_de_l_extension() {
    assert_eq!(langage(Path::new("src/main.rs")), "rs");
    assert_eq!(langage(Path::new("app.PY")), "py");
    assert_eq!(langage(Path::new("x.tsx")), "ts");
    assert_eq!(langage(Path::new("Makefile")), "makefile");
    assert_eq!(langage(Path::new("LISEZMOI")), "txt");
}

#[test]
fn le_fichier_d_un_appel_d_outil() {
    assert_eq!(fichier_du_resume("Lire src/a.rs"), Some("src/a.rs"));
    assert_eq!(fichier_du_resume("Modifier web/mon fichier.js"), Some("web/mon fichier.js"));
    assert_eq!(fichier_du_resume("Écrire notes (v2).md (3 lignes)"), Some("notes (v2).md"));
    assert_eq!(fichier_du_resume("Lancer : cargo test"), None);
    assert_eq!(fichier_du_resume("Lister ."), None);
    assert_eq!(fichier_du_resume("Lire "), None);
}

#[test]
fn ouvrir_modifier_enregistrer() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("a.py");
    fs::write(&f, "print(1)\n").unwrap();
    let mut o = Onglet::ouvrir(&f).unwrap();
    assert_eq!(o.nom(), "a.py");
    assert_eq!(o.etat(), Etat::Propre);
    o.texte.push_str("print(2)\n");
    assert_eq!(o.etat(), Etat::Modifie);
    o.enregistrer().unwrap();
    assert_eq!(o.etat(), Etat::Propre);
    assert_eq!(fs::read_to_string(&f).unwrap(), "print(1)\nprint(2)\n");
}

#[test]
fn on_refuse_les_fichiers_binaires_et_trop_gros() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("img.bin"), [0xFFu8, 0xFE, 0x00, 0xC3]).unwrap();
    assert!(Onglet::ouvrir(&d.path().join("img.bin")).unwrap_err().contains("texte"));
    fs::write(d.path().join("gros.txt"), vec![b'a'; 2_100_000]).unwrap();
    assert!(Onglet::ouvrir(&d.path().join("gros.txt")).unwrap_err().contains("trop gros"));
    assert!(Onglet::ouvrir(&d.path().join("absent.txt")).is_err());
}

#[test]
fn un_onglet_propre_suit_le_disque() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("a.rs");
    fs::write(&f, "fn a() {}\n").unwrap();
    let mut o = Onglet::ouvrir(&f).unwrap();
    assert!(!o.suivre_le_disque(), "rien n'a changé");
    ecrire_plus_tard(&f, "fn b() {}\n"); // l'agent change le fichier
    assert!(o.suivre_le_disque());
    assert_eq!(o.texte, "fn b() {}\n");
    assert_eq!(o.etat(), Etat::Propre);
}

#[test]
fn un_onglet_modifie_signale_le_conflit_sans_rien_ecraser() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("a.rs");
    fs::write(&f, "v1\n").unwrap();
    let mut o = Onglet::ouvrir(&f).unwrap();
    o.texte = "ma version\n".into();
    ecrire_plus_tard(&f, "version de l'agent\n");
    assert!(!o.suivre_le_disque());
    assert_eq!(o.etat(), Etat::Conflit);
    assert_eq!(o.texte, "ma version\n", "le texte de l'éditeur n'est pas écrasé");
    o.reprendre_le_disque();
    assert_eq!(o.texte, "version de l'agent\n");
    assert_eq!(o.etat(), Etat::Propre);
}

#[test]
fn un_fichier_supprime_puis_recree_par_ctrl_s() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("a.txt");
    fs::write(&f, "x").unwrap();
    let mut o = Onglet::ouvrir(&f).unwrap();
    fs::remove_file(&f).unwrap();
    o.suivre_le_disque();
    assert_eq!(o.etat(), Etat::Supprime);
    o.enregistrer().unwrap();
    assert_eq!(o.etat(), Etat::Propre);
    assert_eq!(fs::read_to_string(&f).unwrap(), "x");
}
