//! La boucle de l'agent : la personne demande, le modèle répond ou demande des outils,
//! KORA Dev les lance (avec l'accord de la personne pour ce qui change quelque chose),
//! renvoie les résultats au modèle, et recommence jusqu'à la réponse finale.
//!
//! La boucle tourne dans un fil à part ; elle parle à la fenêtre par des `Evenement`.

use crate::modele::{AppelOutil, Message, Modele, Reponse};
use crate::outils::{self, Outil};
use serde_json::Value;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};

/// Nombre maximal d'allers-retours avec le modèle pour une demande.
pub const TOURS_MAX: usize = 40;

pub fn consignes(dossier: &str) -> String {
    format!(
        "Tu es KORA Dev, un agent de développement qui travaille sur l'ordinateur de la personne, \
dans le dossier de travail « {dossier} ». Tu réponds en français, de façon claire et concise.\n\
Tu as des outils pour lire, écrire et modifier des fichiers, lister, chercher et lancer des commandes \
(Windows : cmd). Avant de modifier du code, lis-le. Fais des changements ciblés avec modifier_fichier, \
vérifie ton travail (tests, compilation) quand c'est possible, et explique à la fin ce que tu as fait. \
Les chemins sont toujours relatifs au dossier de travail. La personne doit accepter chaque écriture et \
chaque commande : si elle refuse, propose autre chose au lieu de recommencer."
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Oui,
    Non,
    /// oui, et ne plus demander pour cet outil pendant la session
    Toujours,
}

#[derive(Debug)]
pub enum Evenement {
    /// le modèle réfléchit (tour n)
    Reflechit(usize),
    /// texte de l'agent
    Texte(String),
    /// l'agent lance un outil
    Appel { id: String, resume: String },
    /// résultat d'un outil
    Resultat { id: String, ok: bool, texte: String },
    /// il faut l'accord de la personne ; répondre sur `reponse`
    Accord { id: String, resume: String, details: String, reponse: Sender<Decision> },
    /// erreur qui arrête la demande
    Erreur(String),
    /// la demande est terminée ; l'historique complet, à garder pour la suite de la conversation
    Fini(Vec<Message>),
}

/// Ce qui est montré à la personne avant d'accepter un outil.
pub fn details_accord(outil: Outil, args: &Value) -> String {
    let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match outil {
        Outil::Ecrire => format!("Fichier : {}\n\n{}", s("chemin"), s("contenu")),
        Outil::Modifier => {
            let moins: String = s("ancien").lines().map(|l| format!("- {l}\n")).collect();
            let plus: String = s("nouveau").lines().map(|l| format!("+ {l}\n")).collect();
            format!("Fichier : {}\n\n{moins}{plus}", s("chemin"))
        }
        Outil::Commande => format!("Dossier : le dossier de travail\n\n{}", s("commande")),
        _ => String::new(),
    }
}

pub struct Session {
    pub racine: PathBuf,
    /// outils acceptés « toujours » pendant cette session
    pub toujours: Arc<Mutex<HashSet<&'static str>>>,
    pub arret: Arc<AtomicBool>,
}

impl Session {
    pub fn new(racine: PathBuf) -> Self {
        Session { racine, toujours: Arc::new(Mutex::new(HashSet::new())), arret: Arc::new(AtomicBool::new(false)) }
    }
}

/// Traite une demande jusqu'au bout. `historique` contient déjà les consignes et les échanges précédents.
pub fn traiter(modele: &dyn Modele, session: &Session, mut historique: Vec<Message>, demande: String, sortie: &Sender<Evenement>) {
    historique.push(Message::personne(demande));
    let definitions: Vec<Value> = Outil::TOUS.iter().map(|o| o.definition()).collect();
    for tour in 1..=TOURS_MAX {
        if session.arret.load(Ordering::SeqCst) {
            let _ = sortie.send(Evenement::Erreur("Arrêté.".into()));
            let _ = sortie.send(Evenement::Fini(historique));
            return;
        }
        let _ = sortie.send(Evenement::Reflechit(tour));
        let Reponse { texte, appels } = match modele.repondre(&historique, &definitions) {
            Ok(r) => r,
            Err(e) => {
                let _ = sortie.send(Evenement::Erreur(e));
                let _ = sortie.send(Evenement::Fini(historique));
                return;
            }
        };
        if !texte.trim().is_empty() {
            let _ = sortie.send(Evenement::Texte(texte.clone()));
        }
        historique.push(Message::agent(texte, appels.clone()));
        if appels.is_empty() {
            let _ = sortie.send(Evenement::Fini(historique));
            return;
        }
        for appel in appels {
            let resultat = lancer_outil(&appel, session, sortie);
            historique.push(Message::resultat(appel.id.clone(), resultat));
        }
    }
    let _ = sortie.send(Evenement::Erreur(format!("Arrêté après {TOURS_MAX} étapes : la demande est peut-être trop large.")));
    let _ = sortie.send(Evenement::Fini(historique));
}

/// Lance un outil (après accord si besoin) et renvoie le texte donné au modèle.
fn lancer_outil(appel: &AppelOutil, session: &Session, sortie: &Sender<Evenement>) -> String {
    let Some(outil) = Outil::depuis_nom(&appel.nom) else {
        let t = format!("Erreur : outil inconnu « {} ».", appel.nom);
        let _ = sortie.send(Evenement::Resultat { id: appel.id.clone(), ok: false, texte: t.clone() });
        return t;
    };
    let resume = outils::resume(outil, &appel.arguments);
    let _ = sortie.send(Evenement::Appel { id: appel.id.clone(), resume: resume.clone() });

    if outil.demande_accord() && !session.toujours.lock().unwrap().contains(outil.nom()) {
        let (tx, rx) = mpsc::channel();
        let _ = sortie.send(Evenement::Accord {
            id: appel.id.clone(),
            resume: resume.clone(),
            details: details_accord(outil, &appel.arguments),
            reponse: tx,
        });
        // si la fenêtre est fermée ou la demande arrêtée, c'est un refus
        let decision = rx.recv().unwrap_or(Decision::Non);
        match decision {
            Decision::Non => {
                let t = "La personne a refusé cette action.".to_string();
                let _ = sortie.send(Evenement::Resultat { id: appel.id.clone(), ok: false, texte: t.clone() });
                return t;
            }
            Decision::Toujours => {
                session.toujours.lock().unwrap().insert(outil.nom());
            }
            Decision::Oui => {}
        }
    }

    let (ok, texte) = match outils::executer(outil, &appel.arguments, &session.racine, &session.arret) {
        Ok(t) => (true, t),
        Err(e) => (false, format!("Erreur : {e}")),
    };
    let _ = sortie.send(Evenement::Resultat { id: appel.id.clone(), ok, texte: texte.clone() });
    texte
}
