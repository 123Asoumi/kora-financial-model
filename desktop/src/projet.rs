//! Le projet ouvert dans l'éditeur : l'arbre des fichiers et les onglets de code.
//!
//! Un onglet garde le texte en cours d'édition et le texte enregistré sur le disque. Quand l'agent (ou un
//! autre programme) change le fichier, l'onglet se recharge tout seul s'il n'a pas de modification non
//! enregistrée ; sinon il le signale, sans rien écraser.

use crate::outils::DOSSIERS_IGNORES;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Un élément de l'arbre des fichiers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Element {
    pub nom: String,
    pub chemin: PathBuf,
    pub dossier: bool,
}

/// Le contenu d'un dossier : les dossiers d'abord, puis les fichiers, par ordre alphabétique (sans tenir compte
/// des majuscules). Les dossiers lourds (.git, target, node_modules…) sont gardés mais marqués à part par l'appelant.
pub fn enfants(dossier: &Path) -> Vec<Element> {
    let Ok(lecture) = fs::read_dir(dossier) else { return vec![] };
    let mut v: Vec<Element> = lecture
        .flatten()
        .map(|e| Element {
            nom: e.file_name().to_string_lossy().to_string(),
            chemin: e.path(),
            dossier: e.file_type().map(|t| t.is_dir()).unwrap_or(false),
        })
        .collect();
    v.sort_by(|a, b| b.dossier.cmp(&a.dossier).then_with(|| a.nom.to_lowercase().cmp(&b.nom.to_lowercase())));
    v
}

/// Vrai pour un dossier qu'on n'ouvre pas par défaut dans l'arbre (.git, target, node_modules…).
pub fn dossier_lourd(nom: &str) -> bool {
    DOSSIERS_IGNORES.contains(&nom)
}

/// Le nom de langage pour la coloration syntaxique, d'après l'extension.
pub fn langage(chemin: &Path) -> &'static str {
    let ext = chemin.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let nom = chemin.file_name().and_then(|n| n.to_str()).unwrap_or("");
    match ext.as_str() {
        "rs" => "rs",
        "py" => "py",
        "js" | "mjs" | "cjs" | "jsx" => "js",
        "ts" | "tsx" => "ts",
        "json" => "json",
        "toml" => "toml",
        "yml" | "yaml" => "yaml",
        "html" | "htm" => "html",
        "css" => "css",
        "md" => "md",
        "sh" | "bash" => "sh",
        "c" | "h" => "c",
        "cpp" | "cc" | "hpp" => "cpp",
        "java" => "java",
        "go" => "go",
        "php" => "php",
        "sql" => "sql",
        "xml" => "xml",
        "kt" => "kotlin",
        "cs" => "cs",
        _ if nom == "Makefile" => "makefile",
        _ => "txt",
    }
}

fn date(chemin: &Path) -> Option<SystemTime> {
    fs::metadata(chemin).and_then(|m| m.modified()).ok()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Etat {
    /// identique au disque
    Propre,
    /// modifié dans l'éditeur, pas encore enregistré
    Modifie,
    /// modifié dans l'éditeur ET changé sur le disque par quelqu'un d'autre
    Conflit,
    /// le fichier a disparu du disque
    Supprime,
}

#[derive(Debug, Clone)]
pub struct Onglet {
    pub chemin: PathBuf,
    pub texte: String,
    pub sur_disque: String,
    pub date: Option<SystemTime>,
    pub conflit: bool,
    pub supprime: bool,
}

/// Taille maximale d'un fichier ouvert dans l'éditeur.
pub const TAILLE_EDITEUR: u64 = 2_000_000;

impl Onglet {
    pub fn ouvrir(chemin: &Path) -> Result<Onglet, String> {
        let m = fs::metadata(chemin).map_err(|e| format!("ouverture impossible : {e}"))?;
        if m.len() > TAILLE_EDITEUR {
            return Err(format!("fichier trop gros pour l'éditeur ({} Ko)", m.len() / 1024));
        }
        let octets = fs::read(chemin).map_err(|e| format!("ouverture impossible : {e}"))?;
        let texte = String::from_utf8(octets).map_err(|_| "ce n'est pas un fichier texte (UTF-8)".to_string())?;
        Ok(Onglet { chemin: chemin.to_path_buf(), sur_disque: texte.clone(), texte, date: date(chemin), conflit: false, supprime: false })
    }

    pub fn nom(&self) -> String {
        self.chemin.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    }

    pub fn etat(&self) -> Etat {
        if self.supprime {
            Etat::Supprime
        } else if self.conflit && self.texte != self.sur_disque {
            Etat::Conflit
        } else if self.texte != self.sur_disque {
            Etat::Modifie
        } else {
            Etat::Propre
        }
    }

    pub fn enregistrer(&mut self) -> Result<(), String> {
        if let Some(d) = self.chemin.parent() {
            fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        fs::write(&self.chemin, &self.texte).map_err(|e| format!("enregistrement impossible : {e}"))?;
        self.sur_disque = self.texte.clone();
        self.date = date(&self.chemin);
        self.conflit = false;
        self.supprime = false;
        Ok(())
    }

    /// Relit le disque si le fichier a changé. Renvoie vrai si le texte affiché a changé.
    pub fn suivre_le_disque(&mut self) -> bool {
        let Some(d) = date(&self.chemin) else {
            self.supprime = true;
            return false;
        };
        self.supprime = false;
        if Some(d) == self.date {
            return false;
        }
        let Ok(nouveau) = fs::read_to_string(&self.chemin) else { return false };
        self.date = Some(d);
        if nouveau == self.sur_disque {
            return false;
        }
        let propre = self.texte == self.sur_disque;
        self.sur_disque = nouveau;
        if propre {
            self.texte = self.sur_disque.clone();
            self.conflit = false;
            true
        } else {
            self.conflit = true;
            false
        }
    }

    /// Abandonne les modifications de l'éditeur et reprend le fichier du disque.
    pub fn reprendre_le_disque(&mut self) {
        if let Ok(t) = fs::read_to_string(&self.chemin) {
            self.sur_disque = t;
        }
        self.texte = self.sur_disque.clone();
        self.date = date(&self.chemin);
        self.conflit = false;
    }
}

/// Le fichier visé par un appel d'outil, d'après son résumé (« Lire src/a.rs », « Écrire b.py (3 lignes) »,
/// « Modifier c.js »). Rien pour les autres outils.
pub fn fichier_du_resume(resume: &str) -> Option<&str> {
    let reste = ["Lire ", "Modifier ", "Écrire "].iter().find_map(|p| resume.strip_prefix(p))?;
    let reste = match reste.rfind(" (") {
        Some(i) if resume.starts_with("Écrire ") => &reste[..i],
        _ => reste,
    };
    let reste = reste.trim();
    (!reste.is_empty()).then_some(reste)
}
