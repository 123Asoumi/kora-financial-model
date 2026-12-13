//! Le modèle qui fait réfléchir l'agent.
//!
//! KORA Dev parle le protocole « chat completions » compatible OpenAI, avec les outils (tools).
//! C'est le protocole d'Ollama, de llama.cpp (llama-server), de LM Studio, de vLLM… et du futur
//! service KORA : il suffit de donner l'adresse et le nom du modèle dans les réglages.
//! Par défaut : le modèle « kora » sur le serveur local (Ollama, http://localhost:11434/v1).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppelOutil {
    pub id: String,
    pub nom: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum Role {
    Systeme,
    Personne,
    Agent,
    Outil,
}

/// Un message de la conversation, dans l'ordre où le modèle les voit.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub role: Role,
    pub texte: String,
    /// les outils demandés par l'agent dans ce message
    pub appels: Vec<AppelOutil>,
    /// pour un résultat d'outil : l'appel auquel il répond
    pub reponse_a: Option<String>,
}

impl Message {
    pub fn systeme(t: impl Into<String>) -> Self {
        Message { role: Role::Systeme, texte: t.into(), appels: vec![], reponse_a: None }
    }
    pub fn personne(t: impl Into<String>) -> Self {
        Message { role: Role::Personne, texte: t.into(), appels: vec![], reponse_a: None }
    }
    pub fn agent(t: impl Into<String>, appels: Vec<AppelOutil>) -> Self {
        Message { role: Role::Agent, texte: t.into(), appels, reponse_a: None }
    }
    pub fn resultat(id: impl Into<String>, t: impl Into<String>) -> Self {
        Message { role: Role::Outil, texte: t.into(), appels: vec![], reponse_a: Some(id.into()) }
    }

    /// Le message au format de l'API compatible OpenAI.
    pub fn vers_api(&self) -> Value {
        match self.role {
            Role::Systeme => json!({ "role": "system", "content": self.texte }),
            Role::Personne => json!({ "role": "user", "content": self.texte }),
            Role::Outil => json!({ "role": "tool", "content": self.texte, "tool_call_id": self.reponse_a.clone().unwrap_or_default() }),
            Role::Agent => {
                let mut m = json!({ "role": "assistant", "content": self.texte });
                if !self.appels.is_empty() {
                    m["tool_calls"] = Value::Array(
                        self.appels
                            .iter()
                            .map(|a| json!({ "id": a.id, "type": "function",
                                "function": { "name": a.nom, "arguments": a.arguments.to_string() } }))
                            .collect(),
                    );
                }
                m
            }
        }
    }
}

/// Ce que le modèle répond : du texte, et peut-être des outils à lancer.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Reponse {
    pub texte: String,
    pub appels: Vec<AppelOutil>,
}

pub trait Modele: Send + Sync {
    fn repondre(&self, messages: &[Message], outils: &[Value]) -> Result<Reponse, String>;
}

/// Un serveur compatible OpenAI (Ollama, llama.cpp, LM Studio, vLLM, service KORA…).
pub struct ServeurCompatible {
    pub adresse: String,
    pub modele: String,
    pub cle: String,
    pub delai: Duration,
}

impl ServeurCompatible {
    pub fn point_d_acces(&self) -> String {
        let base = self.adresse.trim().trim_end_matches('/');
        if base.ends_with("/chat/completions") { base.to_string() } else { format!("{base}/chat/completions") }
    }

    pub fn corps(&self, messages: &[Message], outils: &[Value]) -> Value {
        let mut corps = json!({
            "model": self.modele,
            "messages": messages.iter().map(Message::vers_api).collect::<Vec<_>>(),
            "stream": false,
        });
        if !outils.is_empty() {
            corps["tools"] = Value::Array(outils.to_vec());
            corps["tool_choice"] = json!("auto");
        }
        corps
    }

    /// Vrai si le serveur répond (GET …/models, 5 secondes au plus, quel que soit le code HTTP), sans faire travailler le modèle.
    pub fn joignable(&self) -> bool {
        let base = self.adresse.trim().trim_end_matches('/').trim_end_matches("/chat/completions");
        if base.is_empty() {
            return false;
        }
        let agent: ureq::Agent =
            ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(5))).http_status_as_error(false).build().into();
        let mut requete = agent.get(&format!("{base}/models"));
        if !self.cle.trim().is_empty() {
            requete = requete.header("Authorization", &format!("Bearer {}", self.cle.trim()));
        }
        requete.call().is_ok() // toute réponse HTTP montre que le serveur tourne
    }
}

/// Lit la réponse JSON d'une API compatible OpenAI.
pub fn lire_reponse(v: &Value) -> Result<Reponse, String> {
    if let Some(e) = v.get("error") {
        let m = e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| e.to_string());
        return Err(format!("le modèle a renvoyé une erreur : {m}"));
    }
    let message = v.pointer("/choices/0/message").ok_or("réponse du modèle illisible (pas de « choices »)")?;
    let texte = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
    let mut appels = Vec::new();
    if let Some(liste) = message.get("tool_calls").and_then(Value::as_array) {
        for (i, a) in liste.iter().enumerate() {
            let nom = a.pointer("/function/name").and_then(Value::as_str).unwrap_or("").to_string();
            let brut = a.pointer("/function/arguments").cloned().unwrap_or(Value::Null);
            // les arguments arrivent en texte JSON (OpenAI) ou déjà en objet (certains serveurs)
            let arguments = match brut {
                Value::String(s) if s.trim().is_empty() => json!({}),
                Value::String(s) => serde_json::from_str(&s).unwrap_or_else(|_| json!({ "_illisible": s })),
                Value::Null => json!({}),
                autre => autre,
            };
            let id = a.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("appel_{i}"));
            appels.push(AppelOutil { id, nom, arguments });
        }
    }
    Ok(Reponse { texte, appels })
}

impl Modele for ServeurCompatible {
    fn repondre(&self, messages: &[Message], outils: &[Value]) -> Result<Reponse, String> {
        if self.adresse.trim().is_empty() {
            return Err("aucune adresse de modèle : ouvre les Réglages".into());
        }
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(self.delai))
            .http_status_as_error(false)
            .build()
            .into();
        let mut requete = agent.post(&self.point_d_acces()).header("Content-Type", "application/json");
        if !self.cle.trim().is_empty() {
            requete = requete.header("Authorization", &format!("Bearer {}", self.cle.trim()));
        }
        let mut reponse = requete
            .send_json(self.corps(messages, outils))
            .map_err(|e| format!("le modèle ne répond pas ({}) : {e}", self.adresse))?;
        let statut = reponse.status().as_u16();
        let texte = reponse.body_mut().read_to_string().map_err(|e| format!("réponse illisible : {e}"))?;
        let v: Value = serde_json::from_str(&texte).map_err(|_| {
            let debut: String = texte.chars().take(300).collect();
            format!("réponse du modèle illisible (HTTP {statut}) : {debut}")
        })?;
        if statut >= 400 && v.get("error").is_none() {
            return Err(format!("le modèle a refusé la demande (HTTP {statut})"));
        }
        lire_reponse(&v)
    }
}

/// Un faux modèle qui rejoue des réponses écrites d'avance : pour les tests.
pub struct ModeleSimule {
    pub reponses: std::sync::Mutex<std::collections::VecDeque<Result<Reponse, String>>>,
    pub recus: std::sync::Mutex<Vec<Vec<Message>>>,
}

impl ModeleSimule {
    pub fn new(reponses: Vec<Result<Reponse, String>>) -> Self {
        ModeleSimule { reponses: std::sync::Mutex::new(reponses.into()), recus: std::sync::Mutex::new(vec![]) }
    }
}

impl Modele for ModeleSimule {
    fn repondre(&self, messages: &[Message], _outils: &[Value]) -> Result<Reponse, String> {
        self.recus.lock().unwrap().push(messages.to_vec());
        self.reponses.lock().unwrap().pop_front().unwrap_or_else(|| Ok(Reponse { texte: "Terminé.".into(), appels: vec![] }))
    }
}

impl<T: Modele> Modele for std::sync::Arc<T> {
    fn repondre(&self, messages: &[Message], outils: &[Value]) -> Result<Reponse, String> {
        (**self).repondre(messages, outils)
    }
}
