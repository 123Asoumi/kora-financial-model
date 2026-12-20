use kora_dev::outils::{chemin_sur, executer, Outil};
use serde_json::json;
use std::fs;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

fn arret() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(false))
}

#[test]
fn on_ne_sort_pas_du_dossier() {
    let r = std::path::Path::new("/projet");
    assert_eq!(chemin_sur(r, "src/main.rs").unwrap(), r.join("src/main.rs"));
    assert_eq!(chemin_sur(r, "a/../b.txt").unwrap(), r.join("b.txt"));
    assert_eq!(chemin_sur(r, "").unwrap(), r.to_path_buf());
    for mauvais in ["../secret", "a/../../x", "/etc/passwd", "x\0y"] {
        assert!(chemin_sur(r, mauvais).is_err(), "{mauvais}");
    }
}

#[test]
fn ecrire_lire_modifier() {
    let d = tempfile::tempdir().unwrap();
    let a = arret();
    executer(Outil::Ecrire, &json!({"chemin": "src/a.txt", "contenu": "un\ndeux\ntrois\n"}), d.path(), &a).unwrap();
    let lu = executer(Outil::Lire, &json!({"chemin": "src/a.txt"}), d.path(), &a).unwrap();
    assert!(lu.contains("    2\tdeux"), "{lu}");
    executer(Outil::Modifier, &json!({"chemin": "src/a.txt", "ancien": "deux", "nouveau": "2"}), d.path(), &a).unwrap();
    assert_eq!(fs::read_to_string(d.path().join("src/a.txt")).unwrap(), "un\n2\ntrois\n");
    // passage absent, ou présent plusieurs fois : refusé, fichier inchangé
    assert!(executer(Outil::Modifier, &json!({"chemin": "src/a.txt", "ancien": "zzz", "nouveau": "x"}), d.path(), &a).is_err());
    fs::write(d.path().join("b.txt"), "x x").unwrap();
    let e = executer(Outil::Modifier, &json!({"chemin": "b.txt", "ancien": "x", "nouveau": "y"}), d.path(), &a).unwrap_err();
    assert!(e.contains("2 fois"), "{e}");
    assert_eq!(fs::read_to_string(d.path().join("b.txt")).unwrap(), "x x");
    // écrire hors du dossier : refusé
    assert!(executer(Outil::Ecrire, &json!({"chemin": "../evade.txt", "contenu": "x"}), d.path(), &a).is_err());
    assert!(!d.path().parent().unwrap().join("evade.txt").exists());
}

#[test]
fn lister_et_chercher_sans_dossiers_ignores() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir_all(d.path().join("src")).unwrap();
    fs::create_dir_all(d.path().join("node_modules/lib")).unwrap();
    fs::write(d.path().join("src/main.rs"), "fn main() {\n    println!(\"bonjour\");\n}\n").unwrap();
    fs::write(d.path().join("node_modules/lib/x.js"), "bonjour").unwrap();
    let a = arret();
    let l = executer(Outil::Lister, &json!({}), d.path(), &a).unwrap();
    assert!(l.contains("src/main.rs") && l.contains("node_modules/") && !l.contains("x.js"), "{l}");
    let c = executer(Outil::Chercher, &json!({"motif": "bon.our"}), d.path(), &a).unwrap();
    assert_eq!(c, "src/main.rs:2:     println!(\"bonjour\");");
    assert!(executer(Outil::Chercher, &json!({"motif": "("}), d.path(), &a).is_err());
}

#[test]
fn commande() {
    let d = tempfile::tempdir().unwrap();
    let a = arret();
    let s = executer(Outil::Commande, &json!({"commande": "echo bonjour"}), d.path(), &a).unwrap();
    assert!(s.contains("bonjour") && s.contains("[code de sortie : 0]"), "{s}");
    let s = executer(Outil::Commande, &json!({"commande": "exit 3"}), d.path(), &a).unwrap();
    assert!(s.contains("[code de sortie : 3]"), "{s}");
}

#[test]
fn une_commande_s_arrete() {
    if cfg!(windows) {
        return;
    }
    let d = tempfile::tempdir().unwrap();
    let a = arret();
    let a2 = a.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        a2.store(true, std::sync::atomic::Ordering::SeqCst);
    });
    let debut = std::time::Instant::now();
    let s = executer(Outil::Commande, &json!({"commande": "sleep 30"}), d.path(), &a).unwrap();
    assert!(s.contains("[commande arrêtée]"), "{s}");
    assert!(debut.elapsed().as_millis() < 1500, "{:?}", debut.elapsed());
}
