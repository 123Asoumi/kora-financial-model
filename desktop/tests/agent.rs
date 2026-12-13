use kora_dev::agent::{traiter, Decision, Evenement, Session};
use kora_dev::modele::{lire_reponse, AppelOutil, Message, Modele, ModeleSimule, Reponse, Role, ServeurCompatible};
use serde_json::json;
use std::io::{Read, Write};
use std::sync::mpsc;

fn appel(id: &str, nom: &str, args: serde_json::Value) -> AppelOutil {
    AppelOutil { id: id.into(), nom: nom.into(), arguments: args }
}

/// Lance la demande ; répond `decision` à chaque demande d'accord ; renvoie les événements et l'historique final.
fn derouler(modele: &dyn Modele, session: &Session, demande: &str, decision: Decision) -> (Vec<String>, Vec<Message>) {
    let (tx, rx) = mpsc::channel();
    let mut journal = vec![];
    let mut fin = vec![];
    std::thread::scope(|s| {
        s.spawn(|| traiter(modele, session, vec![Message::systeme("consignes")], demande.into(), &tx));
        for e in rx.iter() {
            match e {
                Evenement::Accord { resume, reponse, .. } => {
                    journal.push(format!("accord:{resume}"));
                    reponse.send(decision).unwrap();
                }
                Evenement::Appel { resume, .. } => journal.push(format!("appel:{resume}")),
                Evenement::Resultat { ok, .. } => journal.push(format!("resultat:{ok}")),
                Evenement::Texte(t) => journal.push(format!("texte:{t}")),
                Evenement::Erreur(t) => journal.push(format!("erreur:{t}")),
                Evenement::Reflechit(_) => {}
                Evenement::Fini(h) => {
                    fin = h;
                    break;
                }
            }
        }
    });
    (journal, fin)
}

#[test]
fn lit_modifie_avec_accord_puis_repond() {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("a.txt"), "bonjour monde").unwrap();
    let m = ModeleSimule::new(vec![
        Ok(Reponse { texte: "Je regarde.".into(), appels: vec![appel("1", "lire_fichier", json!({"chemin": "a.txt"}))] }),
        Ok(Reponse { texte: String::new(), appels: vec![appel("2", "modifier_fichier", json!({"chemin": "a.txt", "ancien": "monde", "nouveau": "Bénin"}))] }),
        Ok(Reponse { texte: "C'est fait.".into(), appels: vec![] }),
    ]);
    let session = Session::new(d.path().to_path_buf());
    let (journal, historique) = derouler(&m, &session, "Remplace monde par Bénin", Decision::Oui);
    assert_eq!(
        journal,
        vec!["texte:Je regarde.", "appel:Lire a.txt", "resultat:true", "appel:Modifier a.txt", "accord:Modifier a.txt", "resultat:true", "texte:C'est fait."]
    );
    assert_eq!(std::fs::read_to_string(d.path().join("a.txt")).unwrap(), "bonjour Bénin");
    // le modèle a reçu le résultat de la lecture, relié à son appel
    let vus = m.recus.lock().unwrap();
    let dernier = vus[1].last().unwrap();
    assert_eq!(dernier.role, Role::Outil);
    assert_eq!(dernier.reponse_a.as_deref(), Some("1"));
    assert!(dernier.texte.contains("bonjour monde"));
    assert_eq!(historique.len(), 1 + 1 + 2 + 2 + 1); // consignes, demande, (agent+résultat)×2, réponse finale
}

#[test]
fn refus_rien_n_est_change_et_le_modele_le_sait() {
    let d = tempfile::tempdir().unwrap();
    let m = ModeleSimule::new(vec![
        Ok(Reponse { texte: String::new(), appels: vec![appel("1", "ecrire_fichier", json!({"chemin": "x.txt", "contenu": "x"}))] }),
        Ok(Reponse { texte: "D'accord, je n'écris rien.".into(), appels: vec![] }),
    ]);
    let session = Session::new(d.path().to_path_buf());
    let (journal, historique) = derouler(&m, &session, "écris x", Decision::Non);
    assert!(journal.contains(&"resultat:false".to_string()));
    assert!(!d.path().join("x.txt").exists());
    assert!(historique.iter().any(|m| m.role == Role::Outil && m.texte.contains("refusé")));
}

#[test]
fn toujours_ne_redemande_plus_pour_cet_outil() {
    let d = tempfile::tempdir().unwrap();
    let m = ModeleSimule::new(vec![
        Ok(Reponse { texte: String::new(), appels: vec![appel("1", "commande", json!({"commande": "echo a"}))] }),
        Ok(Reponse { texte: String::new(), appels: vec![appel("2", "commande", json!({"commande": "echo b"}))] }),
        Ok(Reponse { texte: "fini".into(), appels: vec![] }),
    ]);
    let session = Session::new(d.path().to_path_buf());
    let (journal, _) = derouler(&m, &session, "lance", Decision::Toujours);
    assert_eq!(journal.iter().filter(|l| l.starts_with("accord:")).count(), 1, "{journal:?}");
}

#[test]
fn outil_inconnu_et_erreur_du_modele() {
    let d = tempfile::tempdir().unwrap();
    let m = ModeleSimule::new(vec![
        Ok(Reponse { texte: String::new(), appels: vec![appel("1", "effacer_tout", json!({}))] }),
        Err("le modèle ne répond pas".into()),
    ]);
    let session = Session::new(d.path().to_path_buf());
    let (journal, _) = derouler(&m, &session, "?", Decision::Oui);
    assert!(journal.contains(&"resultat:false".to_string()));
    assert!(journal.iter().any(|l| l == "erreur:le modèle ne répond pas"), "{journal:?}");
}

#[test]
fn lit_la_reponse_openai_avec_outils() {
    let v = json!({"choices": [{"message": {"role": "assistant", "content": null, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "lire_fichier", "arguments": "{\"chemin\":\"a.rs\"}"}},
        {"id": "c2", "type": "function", "function": {"name": "lister", "arguments": {"chemin": "."}}}
    ]}}]});
    let r = lire_reponse(&v).unwrap();
    assert_eq!(r.texte, "");
    assert_eq!(r.appels[0].arguments, json!({"chemin": "a.rs"}));
    assert_eq!(r.appels[1].arguments, json!({"chemin": "."}));
    assert!(lire_reponse(&json!({"error": {"message": "model 'kora' not found"}})).unwrap_err().contains("not found"));
    // l'historique repart au bon format
    let m = Message::agent("", r.appels);
    assert_eq!(m.vers_api()["tool_calls"][0]["function"]["arguments"], json!("{\"chemin\":\"a.rs\"}"));
}

/// Un vrai serveur HTTP local qui imite Ollama : on vérifie la requête envoyée et la lecture de la réponse.
#[test]
fn parle_a_un_serveur_compatible() {
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let serveur = std::thread::spawn(move || {
        let (mut flux, _) = ecoute.accept().unwrap();
        // on lit jusqu'à ce que le client se taise (le corps peut arriver en morceaux, sans Content-Length)
        flux.set_read_timeout(Some(std::time::Duration::from_millis(400))).unwrap();
        let mut tampon = vec![0u8; 65536];
        let mut recu = Vec::new();
        while let Ok(n) = flux.read(&mut tampon) {
            if n == 0 {
                break;
            }
            recu.extend_from_slice(&tampon[..n]);
        }
        let corps = json!({"choices": [{"message": {"role": "assistant", "content": "OK"}}]}).to_string();
        write!(flux, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}", corps.len(), corps).unwrap();
        String::from_utf8_lossy(&recu).to_string()
    });
    let m = ServeurCompatible { adresse: format!("http://127.0.0.1:{port}/v1/"), modele: "kora".into(), cle: "secret".into(), delai: std::time::Duration::from_secs(10) };
    let r = m.repondre(&[Message::personne("Réponds seulement : OK")], &[kora_dev::outils::Outil::Lire.definition()]);
    let requete = serveur.join().unwrap();
    assert_eq!(r.unwrap().texte, "OK");
    assert!(requete.starts_with("POST /v1/chat/completions"), "{requete}");
    assert!(requete.to_lowercase().contains("authorization: bearer secret"), "{requete}");
    let corps: serde_json::Value = serde_json::from_str(&requete[requete.find("\r\n\r\n").unwrap() + 4..]).unwrap();
    assert_eq!(corps["model"], "kora");
    assert_eq!(corps["messages"][0], json!({"role": "user", "content": "Réponds seulement : OK"}));
    assert_eq!(corps["tools"][0]["function"]["name"], "lire_fichier");
}

#[test]
fn sans_serveur_une_erreur_claire() {
    let m = ServeurCompatible { adresse: "http://127.0.0.1:9/v1".into(), modele: "kora".into(), cle: String::new(), delai: std::time::Duration::from_secs(3) };
    let e = m.repondre(&[Message::personne("x")], &[]).unwrap_err();
    assert!(e.contains("ne répond pas"), "{e}");
    let vide = ServeurCompatible { adresse: " ".into(), ..m };
    assert!(vide.repondre(&[], &[]).unwrap_err().contains("Réglages"));
}
