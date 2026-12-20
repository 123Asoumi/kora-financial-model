//! Les conversations gardées sur le disque (une par fichier JSON) et leur affichage sous forme de fil.
//!
//! Dossier : `%APPDATA%\KORA-dev\conversations\` sous Windows. Chaque conversation retient son projet,
//! son titre (la première demande) et tout l'historique échangé avec le modèle.

use crate::modele::{Message, Role};
use crate::outils::{self, Outil};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Conversation {
    pub id: String,
    pub projet: PathBuf,
    pub titre: String,
    /// dernière mise à jour, en secondes depuis 1970
    pub maj: u64,
    pub historique: Vec<Message>,
}

pub fn maintenant() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Le dossier des conversations de l'utilisateur.
pub fn dossier() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("KORA-dev").join("conversations"))
}

impl Conversation {
    pub fn nouvelle(projet: PathBuf, historique: Vec<Message>) -> Self {
        let id = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0).to_string();
        Conversation { id, projet, titre: String::new(), maj: maintenant(), historique }
    }

    /// Vrai si la personne a déjà demandé quelque chose (sinon, rien à garder).
    pub fn commencee(&self) -> bool {
        self.historique.iter().any(|m| m.role == Role::Personne)
    }

    pub fn enregistrer(&mut self, dans: &Path) -> Result<(), String> {
        if self.titre.is_empty() {
            if let Some(m) = self.historique.iter().find(|m| m.role == Role::Personne) {
                self.titre = titre_de(&m.texte);
            }
        }
        self.maj = maintenant();
        fs::create_dir_all(dans).map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(dans.join(format!("{}.json", self.id)), json).map_err(|e| e.to_string())
    }

    pub fn supprimer(&self, dans: &Path) {
        let _ = fs::remove_file(dans.join(format!("{}.json", self.id)));
    }
}

/// Toutes les conversations du dossier, la plus récente d'abord. Les fichiers illisibles sont ignorés.
pub fn lister(dans: &Path) -> Vec<Conversation> {
    let Ok(lecture) = fs::read_dir(dans) else { return vec![] };
    let mut v: Vec<Conversation> = lecture
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_str(&fs::read_to_string(e.path()).ok()?).ok())
        .collect();
    v.sort_by(|a, b| b.maj.cmp(&a.maj).then_with(|| b.id.cmp(&a.id)));
    v
}

/// Le titre d'une conversation : la première ligne de la demande, coupée à 60 caractères.
pub fn titre_de(demande: &str) -> String {
    let ligne = demande.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("Conversation");
    if ligne.chars().count() > 60 {
        format!("{}…", ligne.chars().take(59).collect::<String>().trim_end())
    } else {
        ligne.to_string()
    }
}

/// « 3 min », « 2 h », « 5 j », « 2 sem », « 3 mois ».
pub fn age(maj: u64, maintenant: u64) -> String {
    let s = maintenant.saturating_sub(maj);
    match s {
        0..=59 => "à l'instant".into(),
        60..=3599 => format!("{} min", s / 60),
        3600..=86_399 => format!("{} h", s / 3600),
        86_400..=604_799 => format!("{} j", s / 86_400),
        604_800..=2_591_999 => format!("{} sem", s / 604_800),
        _ => format!("{} mois", s / 2_592_000),
    }
}

/// Une ligne du fil de la conversation, telle qu'on l'affiche.
#[derive(Debug, Clone, PartialEq)]
pub enum Ligne {
    Personne(String),
    Agent(String),
    /// `ok` vaut None tant que l'outil tourne
    Outil { id: String, resume: String, ok: Option<bool>, sortie: String },
    Erreur(String),
}

/// Vrai si le texte rendu au modèle signale un échec ou un refus.
pub fn resultat_en_echec(texte: &str) -> bool {
    texte.starts_with("Erreur") || texte == "La personne a refusé cette action."
}

/// Reconstruit le fil affiché à partir de l'historique (pour rouvrir une conversation gardée).
pub fn fil(historique: &[Message]) -> Vec<Ligne> {
    let mut v = vec![];
    for m in historique {
        match m.role {
            Role::Systeme => {}
            Role::Personne => v.push(Ligne::Personne(m.texte.clone())),
            Role::Agent => {
                if !m.texte.trim().is_empty() {
                    v.push(Ligne::Agent(m.texte.clone()));
                }
                for a in &m.appels {
                    let resume = match Outil::depuis_nom(&a.nom) {
                        Some(o) => outils::resume(o, &a.arguments),
                        None => format!("Outil inconnu : {}", a.nom),
                    };
                    v.push(Ligne::Outil { id: a.id.clone(), resume, ok: None, sortie: String::new() });
                }
            }
            Role::Outil => {
                let id = m.reponse_a.clone().unwrap_or_default();
                if let Some(Ligne::Outil { ok, sortie, .. }) =
                    v.iter_mut().rev().find(|l| matches!(l, Ligne::Outil { id: i, .. } if *i == id))
                {
                    *ok = Some(!resultat_en_echec(&m.texte));
                    *sortie = m.texte.clone();
                }
            }
        }
    }
    // un outil resté sans résultat (conversation arrêtée) n'est pas « en cours »
    for l in &mut v {
        if let Ligne::Outil { ok: ok @ None, .. } = l {
            *ok = Some(false);
        }
    }
    v
}

/// Sépare un résumé d'outil en verbe et objet, au passé une fois l'action finie :
/// « Modifier src/a.rs » → (« Modifié », « src/a.rs »).
pub fn decouper(resume: &str, fini: bool) -> (String, String) {
    const VERBES: [(&str, &str, &str); 6] = [
        ("Lancer : ", "Lancer", "Lancé"),
        ("Lire ", "Lire", "Lu"),
        ("Écrire ", "Écrire", "Écrit"),
        ("Modifier ", "Modifier", "Modifié"),
        ("Lister ", "Lister", "Listé"),
        ("Chercher ", "Chercher", "Cherché"),
    ];
    for (prefixe, present, passe) in VERBES {
        if let Some(reste) = resume.strip_prefix(prefixe) {
            return ((if fini { passe } else { present }).to_string(), reste.to_string());
        }
    }
    (resume.to_string(), String::new())
}
