//! Les réglages de KORA Dev, gardés dans le dossier de configuration de l'utilisateur
//! (Windows : %APPDATA%\KORA-dev\reglages.json).

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Reglages {
    /// adresse du serveur compatible OpenAI (sans /chat/completions)
    pub adresse: String,
    /// nom du modèle sur ce serveur
    pub modele: String,
    /// clé d'API, si le serveur en demande une (gardée en clair dans le fichier de réglages)
    pub cle: String,
    /// délai maximal d'une réponse du modèle, en secondes
    pub delai: u64,
    /// dernier dossier de travail
    pub dossier: Option<PathBuf>,
    /// les projets montrés dans la barre latérale, le plus récent d'abord
    pub projets: Vec<PathBuf>,
    /// « Moins d'animations » : la mascotte reste immobile et l'interface ne bouge plus
    pub calme: bool,
}

impl Default for Reglages {
    fn default() -> Self {
        Reglages {
            adresse: "http://localhost:11434/v1".into(),
            modele: "kora".into(),
            cle: String::new(),
            delai: 300,
            dossier: None,
            projets: vec![],
            calme: false,
        }
    }
}

impl Reglages {
    pub fn fichier() -> Option<PathBuf> {
        dirs::config_dir().map(|d| d.join("KORA-dev").join("reglages.json"))
    }

    pub fn charger() -> Self {
        Self::fichier()
            .and_then(|f| std::fs::read_to_string(f).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn enregistrer(&self) -> Result<(), String> {
        let f = Self::fichier().ok_or("dossier de configuration introuvable")?;
        if let Some(d) = f.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        std::fs::write(f, serde_json::to_string_pretty(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }
}
