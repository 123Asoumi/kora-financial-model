use kora_dev::conversations::{age, decouper, fil, lister, resultat_en_echec, titre_de, Conversation, Ligne};
use kora_dev::modele::{AppelOutil, Message};
use serde_json::json;
use std::path::PathBuf;

fn appel(id: &str, nom: &str, args: serde_json::Value) -> AppelOutil {
    AppelOutil { id: id.into(), nom: nom.into(), arguments: args }
}

#[test]
fn le_titre_est_la_premiere_ligne_coupee() {
    assert_eq!(titre_de("\n  Corrige les tests  \nmerci"), "Corrige les tests");
    let long = "é".repeat(80);
    let t = titre_de(&long);
    assert_eq!(t.chars().count(), 60);
    assert!(t.ends_with('…'));
    assert_eq!(titre_de("   "), "Conversation");
}

#[test]
fn l_age_en_mots() {
    assert_eq!(age(1000, 1030), "à l'instant");
    assert_eq!(age(0, 5 * 60), "5 min");
    assert_eq!(age(0, 3 * 3600), "3 h");
    assert_eq!(age(0, 2 * 86_400), "2 j");
    assert_eq!(age(0, 15 * 86_400), "2 sem");
    assert_eq!(age(0, 70 * 86_400), "2 mois");
    assert_eq!(age(500, 100), "à l'instant", "une date dans le futur ne fait pas planter");
}

#[test]
fn verbe_et_objet() {
    assert_eq!(decouper("Modifier src/a.rs", true), ("Modifié".into(), "src/a.rs".into()));
    assert_eq!(decouper("Modifier src/a.rs", false), ("Modifier".into(), "src/a.rs".into()));
    assert_eq!(decouper("Lancer : cargo test", true), ("Lancé".into(), "cargo test".into()));
    assert_eq!(decouper("Écrire b.py (3 lignes)", true), ("Écrit".into(), "b.py (3 lignes)".into()));
    assert_eq!(decouper("Chercher « fn »", true), ("Cherché".into(), "« fn »".into()));
    assert_eq!(decouper("Outil inconnu : x", true), ("Outil inconnu : x".into(), String::new()));
}

#[test]
fn le_fil_se_reconstruit_depuis_l_historique() {
    let h = vec![
        Message::systeme("consignes"),
        Message::personne("Ajoute un !"),
        Message::agent("Je regarde.", vec![appel("a1", "lire_fichier", json!({"chemin": "src/a.py"}))]),
        Message::resultat("a1", "1  print(1)"),
        Message::agent(
            "",
            vec![
                appel("a2", "modifier_fichier", json!({"chemin": "src/a.py", "ancien": "1", "nouveau": "2"})),
                appel("a3", "commande", json!({"commande": "rm -rf /"})),
            ],
        ),
        Message::resultat("a2", "Erreur : passage introuvable"),
        Message::resultat("a3", "La personne a refusé cette action."),
        Message::agent("", vec![appel("a4", "lister", json!({}))]),
        // pas de résultat pour a4 : la conversation a été arrêtée
    ];
    let f = fil(&h);
    assert_eq!(f[0], Ligne::Personne("Ajoute un !".into()));
    assert_eq!(f[1], Ligne::Agent("Je regarde.".into()));
    assert!(matches!(&f[2], Ligne::Outil { resume, ok: Some(true), sortie, .. } if resume == "Lire src/a.py" && sortie == "1  print(1)"));
    assert!(matches!(&f[3], Ligne::Outil { resume, ok: Some(false), .. } if resume == "Modifier src/a.py"));
    assert!(matches!(&f[4], Ligne::Outil { resume, ok: Some(false), .. } if resume == "Lancer : rm -rf /"));
    assert!(matches!(&f[5], Ligne::Outil { ok: Some(false), .. }), "un outil sans résultat n'est pas « en cours »");
    assert_eq!(f.len(), 6, "le message système et les textes vides ne s'affichent pas");
    assert!(resultat_en_echec("Erreur : x") && !resultat_en_echec("ok"));
}

#[test]
fn enregistrer_lister_supprimer() {
    let d = tempfile::tempdir().unwrap();
    let mut a = Conversation::nouvelle(PathBuf::from("/projets/a"), vec![Message::systeme("s")]);
    assert!(!a.commencee());
    a.historique.push(Message::personne("Première demande\nsuite"));
    assert!(a.commencee());
    a.enregistrer(d.path()).unwrap();
    assert_eq!(a.titre, "Première demande");

    let mut b = Conversation::nouvelle(PathBuf::from("/projets/b"), vec![Message::personne("Deuxième")]);
    b.id = format!("{}9", a.id); // id différent même dans la même milliseconde
    b.enregistrer(d.path()).unwrap();
    a.maj = 1; // a devient la plus ancienne
    std::fs::write(d.path().join(format!("{}.json", a.id)), serde_json::to_string(&a).unwrap()).unwrap();
    std::fs::write(d.path().join("abime.json"), "{pas du json").unwrap();

    let l = lister(d.path());
    assert_eq!(l.len(), 2, "le fichier abîmé est ignoré");
    assert_eq!(l[0].titre, "Deuxième", "la plus récente d'abord");
    assert_eq!(l[1].historique, a.historique);

    l[0].supprimer(d.path());
    assert_eq!(lister(d.path()).len(), 1);
    assert!(lister(&d.path().join("absent")).is_empty());
}
