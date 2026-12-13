//! Les outils de l'agent : lire, écrire, modifier, lister, chercher, lancer une commande.
//!
//! Tout se passe dans le dossier de travail choisi : un chemin qui en sort est refusé.
//! Les outils qui changent quelque chose (écrire, modifier, commande) demandent l'accord de la personne
//! (voir `Outil::demande_accord` et `agent.rs`).

use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Taille maximale d'un fichier lu ou d'une sortie de commande renvoyée au modèle.
pub const TAILLE_MAX: usize = 100_000;
/// Nombre maximal de résultats d'une recherche.
pub const RESULTATS_MAX: usize = 200;
/// Durée maximale d'une commande.
pub const DUREE_COMMANDE: Duration = Duration::from_secs(120);
/// Dossiers qu'on ne parcourt jamais (lister, chercher).
pub const DOSSIERS_IGNORES: [&str; 6] = [".git", "target", "node_modules", "dist", "build", ".venv"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outil {
    Lire,
    Ecrire,
    Modifier,
    Lister,
    Chercher,
    Commande,
}

impl Outil {
    pub const TOUS: [Outil; 6] = [Outil::Lire, Outil::Ecrire, Outil::Modifier, Outil::Lister, Outil::Chercher, Outil::Commande];

    pub fn nom(self) -> &'static str {
        match self {
            Outil::Lire => "lire_fichier",
            Outil::Ecrire => "ecrire_fichier",
            Outil::Modifier => "modifier_fichier",
            Outil::Lister => "lister",
            Outil::Chercher => "chercher",
            Outil::Commande => "commande",
        }
    }

    pub fn depuis_nom(nom: &str) -> Option<Outil> {
        Outil::TOUS.into_iter().find(|o| o.nom() == nom)
    }

    /// Vrai si l'outil change des fichiers ou lance un programme : il faut l'accord de la personne.
    pub fn demande_accord(self) -> bool {
        matches!(self, Outil::Ecrire | Outil::Modifier | Outil::Commande)
    }

    /// La description donnée au modèle (format « tools » des API compatibles OpenAI).
    pub fn definition(self) -> Value {
        let (description, proprietes, requis): (&str, Value, Vec<&str>) = match self {
            Outil::Lire => (
                "Lit un fichier texte du dossier de travail. Renvoie son contenu avec les numéros de ligne.",
                json!({ "chemin": { "type": "string", "description": "Chemin relatif au dossier de travail" } }),
                vec!["chemin"],
            ),
            Outil::Ecrire => (
                "Crée ou remplace entièrement un fichier du dossier de travail (les dossiers manquants sont créés).",
                json!({
                    "chemin": { "type": "string", "description": "Chemin relatif au dossier de travail" },
                    "contenu": { "type": "string", "description": "Tout le contenu du fichier" }
                }),
                vec!["chemin", "contenu"],
            ),
            Outil::Modifier => (
                "Remplace un passage exact d'un fichier par un autre. Le passage doit apparaître une seule fois.",
                json!({
                    "chemin": { "type": "string", "description": "Chemin relatif au dossier de travail" },
                    "ancien": { "type": "string", "description": "Le texte exact à remplacer" },
                    "nouveau": { "type": "string", "description": "Le texte qui le remplace" }
                }),
                vec!["chemin", "ancien", "nouveau"],
            ),
            Outil::Lister => (
                "Liste les fichiers et dossiers d'un dossier (récursif, sans .git, target, node_modules…).",
                json!({
                    "chemin": { "type": "string", "description": "Dossier relatif au dossier de travail ; vide ou « . » pour la racine" },
                    "profondeur": { "type": "integer", "description": "Profondeur maximale (défaut 3)" }
                }),
                vec![],
            ),
            Outil::Chercher => (
                "Cherche une expression régulière dans les fichiers texte du dossier de travail. Renvoie chemin:ligne: texte.",
                json!({
                    "motif": { "type": "string", "description": "Expression régulière (syntaxe Rust)" },
                    "chemin": { "type": "string", "description": "Sous-dossier où chercher (défaut : tout)" }
                }),
                vec!["motif"],
            ),
            Outil::Commande => (
                "Lance une commande dans le dossier de travail (cmd sous Windows, sh ailleurs) et renvoie sa sortie et son code. 2 minutes maximum.",
                json!({ "commande": { "type": "string", "description": "La commande à lancer" } }),
                vec!["commande"],
            ),
        };
        json!({
            "type": "function",
            "function": {
                "name": self.nom(),
                "description": description,
                "parameters": { "type": "object", "properties": proprietes, "required": requis }
            }
        })
    }
}

/// Résumé lisible d'un appel, pour l'écran et pour la demande d'accord.
pub fn resume(outil: Outil, args: &Value) -> String {
    let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match outil {
        Outil::Lire => format!("Lire {}", s("chemin")),
        Outil::Ecrire => format!("Écrire {} ({} lignes)", s("chemin"), s("contenu").lines().count()),
        Outil::Modifier => format!("Modifier {}", s("chemin")),
        Outil::Lister => format!("Lister {}", if s("chemin").is_empty() { ".".into() } else { s("chemin") }),
        Outil::Chercher => format!("Chercher « {} »", s("motif")),
        Outil::Commande => format!("Lancer : {}", s("commande")),
    }
}

/// Le chemin absolu d'un chemin relatif au dossier de travail, ou une erreur s'il en sort.
/// On ne suit pas les liens (le chemin est normalisé sans toucher au disque) et on refuse les chemins absolus.
pub fn chemin_sur(racine: &Path, relatif: &str) -> Result<PathBuf, String> {
    let relatif = relatif.trim();
    if relatif.contains('\0') {
        return Err("chemin invalide".into());
    }
    let p = Path::new(if relatif.is_empty() { "." } else { relatif });
    let mut propre = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::Normal(n) => propre.push(n),
            Component::ParentDir => {
                if !propre.pop() {
                    return Err(format!("« {relatif} » sort du dossier de travail"));
                }
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(format!("« {relatif} » : donne un chemin relatif au dossier de travail"));
            }
        }
    }
    Ok(racine.join(propre))
}

fn texte(args: &Value, cle: &str) -> Result<String, String> {
    args.get(cle).and_then(Value::as_str).map(str::to_string).ok_or_else(|| format!("argument « {cle} » manquant"))
}

fn couper(mut s: String) -> String {
    if s.len() > TAILLE_MAX {
        let mut fin = TAILLE_MAX;
        while !s.is_char_boundary(fin) {
            fin -= 1;
        }
        s.truncate(fin);
        s.push_str("\n… (coupé)");
    }
    s
}

/// Exécute un outil dans `racine`. Renvoie le texte donné au modèle (Ok) ou un message d'erreur (Err).
/// `arret` permet d'interrompre une commande en cours.
pub fn executer(outil: Outil, args: &Value, racine: &Path, arret: &Arc<AtomicBool>) -> Result<String, String> {
    match outil {
        Outil::Lire => {
            let p = chemin_sur(racine, &texte(args, "chemin")?)?;
            let contenu = fs::read(&p).map_err(|e| format!("lecture impossible : {e}"))?;
            let contenu = String::from_utf8(contenu).map_err(|_| "ce n'est pas un fichier texte (UTF-8)".to_string())?;
            let numerote: String = contenu.lines().enumerate().map(|(i, l)| format!("{:>5}\t{l}\n", i + 1)).collect();
            Ok(couper(numerote))
        }
        Outil::Ecrire => {
            let p = chemin_sur(racine, &texte(args, "chemin")?)?;
            let contenu = texte(args, "contenu")?;
            if let Some(parent) = p.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("dossier impossible à créer : {e}"))?;
            }
            fs::write(&p, &contenu).map_err(|e| format!("écriture impossible : {e}"))?;
            Ok(format!("Fichier écrit ({} octets).", contenu.len()))
        }
        Outil::Modifier => {
            let p = chemin_sur(racine, &texte(args, "chemin")?)?;
            let ancien = texte(args, "ancien")?;
            let nouveau = texte(args, "nouveau")?;
            if ancien.is_empty() {
                return Err("« ancien » est vide".into());
            }
            let contenu = fs::read_to_string(&p).map_err(|e| format!("lecture impossible : {e}"))?;
            match contenu.matches(&ancien).count() {
                0 => Err("le passage à remplacer n'est pas dans le fichier".into()),
                1 => {
                    fs::write(&p, contenu.replacen(&ancien, &nouveau, 1)).map_err(|e| format!("écriture impossible : {e}"))?;
                    Ok("Fichier modifié.".into())
                }
                n => Err(format!("le passage apparaît {n} fois : donne plus de contexte pour qu'il soit unique")),
            }
        }
        Outil::Lister => {
            let base = chemin_sur(racine, args.get("chemin").and_then(Value::as_str).unwrap_or(""))?;
            let profondeur = args.get("profondeur").and_then(Value::as_u64).unwrap_or(3).clamp(1, 10) as usize;
            let mut lignes = Vec::new();
            lister(&base, &base, profondeur, &mut lignes);
            if lignes.is_empty() {
                return Ok("(dossier vide ou introuvable)".into());
            }
            let total = lignes.len();
            lignes.truncate(1000);
            let mut s = lignes.join("\n");
            if total > 1000 {
                s.push_str(&format!("\n… ({total} éléments, 1000 affichés)"));
            }
            Ok(s)
        }
        Outil::Chercher => {
            let motif = Regex::new(&texte(args, "motif")?).map_err(|e| format!("expression invalide : {e}"))?;
            let base = chemin_sur(racine, args.get("chemin").and_then(Value::as_str).unwrap_or(""))?;
            let mut fichiers = Vec::new();
            fichiers_de(&base, &mut fichiers);
            let mut trouves = Vec::new();
            'f: for f in fichiers {
                let Ok(contenu) = fs::read_to_string(&f) else { continue };
                let rel = f.strip_prefix(racine).unwrap_or(&f).to_string_lossy().replace('\\', "/");
                for (i, ligne) in contenu.lines().enumerate() {
                    if motif.is_match(ligne) {
                        let l: String = ligne.chars().take(300).collect();
                        trouves.push(format!("{rel}:{}: {}", i + 1, l.trim_end()));
                        if trouves.len() >= RESULTATS_MAX {
                            break 'f;
                        }
                    }
                }
            }
            Ok(if trouves.is_empty() { "Aucun résultat.".into() } else { trouves.join("\n") })
        }
        Outil::Commande => commande(&texte(args, "commande")?, racine, arret),
    }
}

fn ignore(nom: &str) -> bool {
    DOSSIERS_IGNORES.contains(&nom)
}

fn lister(base: &Path, dossier: &Path, profondeur: usize, lignes: &mut Vec<String>) {
    let Ok(lecture) = fs::read_dir(dossier) else { return };
    let mut entrees: Vec<_> = lecture.flatten().collect();
    entrees.sort_by_key(|e| e.file_name());
    for e in entrees {
        let nom = e.file_name().to_string_lossy().to_string();
        let p = e.path();
        let rel = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        let est_dossier = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if est_dossier {
            lignes.push(format!("{rel}/"));
            if !ignore(&nom) && profondeur > 1 {
                lister(base, &p, profondeur - 1, lignes);
            }
        } else {
            lignes.push(rel);
        }
        if lignes.len() > 5000 {
            return;
        }
    }
}

fn fichiers_de(dossier: &Path, sortie: &mut Vec<PathBuf>) {
    if dossier.is_file() {
        sortie.push(dossier.to_path_buf());
        return;
    }
    let Ok(lecture) = fs::read_dir(dossier) else { return };
    let mut entrees: Vec<_> = lecture.flatten().collect();
    entrees.sort_by_key(|e| e.file_name());
    for e in entrees {
        let p = e.path();
        let Ok(t) = e.file_type() else { continue };
        if t.is_dir() {
            if !ignore(&e.file_name().to_string_lossy()) {
                fichiers_de(&p, sortie);
            }
        } else if t.is_file() && e.metadata().map(|m| m.len() < 2_000_000).unwrap_or(false) {
            sortie.push(p);
        }
        if sortie.len() > 20_000 {
            return;
        }
    }
}

fn commande(ligne: &str, racine: &Path, arret: &Arc<AtomicBool>) -> Result<String, String> {
    if ligne.trim().is_empty() {
        return Err("commande vide".into());
    }
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", ligne]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW : pas de fenêtre noire qui s'ouvre
        }
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", ligne]);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            c.process_group(0); // son propre groupe : on pourra arrêter la commande ET ce qu'elle a lancé
        }
        c
    };
    let mut enfant = cmd
        .current_dir(racine)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("lancement impossible : {e}"))?;
    // les sorties sont lues dans des fils à part, pour ne pas bloquer une commande bavarde
    let lire = |flux: Option<Box<dyn Read + Send>>| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut tampon = Vec::new();
            if let Some(mut f) = flux {
                let _ = f.read_to_end(&mut tampon);
            }
            let _ = tx.send(String::from_utf8_lossy(&tampon).to_string());
        });
        rx
    };
    let sortie = lire(enfant.stdout.take().map(|f| Box::new(f) as Box<dyn Read + Send>));
    let erreurs = lire(enfant.stderr.take().map(|f| Box::new(f) as Box<dyn Read + Send>));
    let debut = Instant::now();
    let statut = loop {
        if let Some(s) = enfant.try_wait().map_err(|e| e.to_string())? {
            break Some(s);
        }
        if arret.load(Ordering::SeqCst) || debut.elapsed() > DUREE_COMMANDE {
            tuer_arbre(enfant.id());
            let _ = enfant.kill();
            let _ = enfant.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let mut resultat = String::new();
    // un programme lancé en arrière-plan peut garder la sortie ouverte : on n'attend pas plus de 2 s
    let out = sortie.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    let err = erreurs.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    if !out.is_empty() {
        resultat.push_str(&out);
    }
    if !err.is_empty() {
        if !resultat.is_empty() && !resultat.ends_with('\n') {
            resultat.push('\n');
        }
        resultat.push_str(&err);
    }
    match statut {
        Some(s) => resultat.push_str(&format!("\n[code de sortie : {}]", s.code().map(|c| c.to_string()).unwrap_or("?".into()))),
        None if arret.load(Ordering::SeqCst) => resultat.push_str("\n[commande arrêtée]"),
        None => resultat.push_str(&format!("\n[commande arrêtée après {} s]", DUREE_COMMANDE.as_secs())),
    }
    Ok(couper(resultat))
}

/// Arrête une commande et tout ce qu'elle a lancé.
fn tuer_arbre(pid: u32) {
    if cfg!(windows) {
        let mut c = Command::new("taskkill");
        c.args(["/T", "/F", "/PID", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let _ = c.status();
    } else {
        let _ = Command::new("kill").args(["-KILL", "--", &format!("-{pid}")]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}
