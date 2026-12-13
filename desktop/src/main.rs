// KORA Dev : l'éditeur de code avec son agent de développement (egui).
#![cfg_attr(windows, windows_subsystem = "windows")] // pas de console noire sous Windows

use eframe::egui;
use egui::{Color32, RichText};
use egui_extras::syntax_highlighting::{highlight, CodeTheme};
use kora_dev::agent::{self, Decision, Evenement, Session};
use kora_dev::modele::{Message, Modele, ServeurCompatible};
use kora_dev::outils::{self, Outil};
use kora_dev::projet::{self, Element, Etat, Onglet};
use kora_dev::reglages::Reglages;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::time::Duration;

const VIOLET: Color32 = Color32::from_rgb(0x5B, 0x2F, 0xD6);
const VIOLET_CLAIR: Color32 = Color32::from_rgb(0xEE, 0xE8, 0xFF);
const FOND: Color32 = Color32::from_rgb(0xF6, 0xF3, 0xFF);
const ENCRE: Color32 = Color32::from_rgb(0x1E, 0x15, 0x35);
const DOUX: Color32 = Color32::from_rgb(0x5E, 0x54, 0x78);
const ROUGE: Color32 = Color32::from_rgb(0xD9, 0x2D, 0x20);
const VERT: Color32 = Color32::from_rgb(0x0B, 0x7A, 0x43);
const AMBRE: Color32 = Color32::from_rgb(0xFF, 0xF4, 0xD6);
const TERMINAL: Color32 = Color32::from_rgb(0x1E, 0x15, 0x35);

/// Ce que le terminal garde à l'écran, au plus.
const TERMINAL_MAX: usize = 200_000;

enum Entree {
    Personne(String),
    Agent(String),
    Outil { id: String, resume: String, etat: Option<bool>, sortie: String },
    Erreur(String),
}

struct Accord {
    resume: String,
    details: String,
    reponse: Sender<Decision>,
}

struct App {
    reglages: Reglages,
    brouillon: Reglages,
    voir_reglages: bool,
    test_connexion: Option<Receiver<Result<String, String>>>,
    message_test: String,
    session: Option<Arc<Session>>,
    // l'agent
    historique: Vec<Message>,
    entrees: Vec<Entree>,
    saisie: String,
    recepteur: Option<Receiver<Evenement>>,
    tour: usize,
    accord: Option<Accord>,
    // l'éditeur
    arbre: HashMap<PathBuf, Vec<Element>>,
    onglets: Vec<Onglet>,
    actif: Option<usize>,
    a_fermer: Option<usize>,
    statut: String,
    dernier_coup_d_oeil: f64,
    // le terminal
    ligne: String,
    sortie: String,
    terminal: Option<Receiver<Result<String, String>>>,
    terminal_arret: Arc<AtomicBool>,
    // les panneaux
    voir_fichiers: bool,
    voir_terminal: bool,
    voir_agent: bool,
}

impl App {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        style(&cc.egui_ctx);
        let reglages = Reglages::charger();
        let mut app = App {
            brouillon: reglages.clone(),
            reglages,
            voir_reglages: false,
            test_connexion: None,
            message_test: String::new(),
            session: None,
            historique: vec![],
            entrees: vec![],
            saisie: String::new(),
            recepteur: None,
            tour: 0,
            accord: None,
            arbre: HashMap::new(),
            onglets: vec![],
            actif: None,
            a_fermer: None,
            statut: String::new(),
            dernier_coup_d_oeil: 0.0,
            ligne: String::new(),
            sortie: String::new(),
            terminal: None,
            terminal_arret: Arc::new(AtomicBool::new(false)),
            voir_fichiers: true,
            voir_terminal: true,
            voir_agent: true,
        };
        if let Some(d) = app.reglages.dossier.clone().filter(|d| d.is_dir()) {
            app.ouvrir(d);
        }
        app
    }

    fn en_cours(&self) -> bool {
        self.recepteur.is_some()
    }

    fn modifies(&self) -> usize {
        self.onglets.iter().filter(|o| o.texte != o.sur_disque).count()
    }

    fn modele(&self) -> ServeurCompatible {
        ServeurCompatible {
            adresse: self.reglages.adresse.clone(),
            modele: self.reglages.modele.clone(),
            cle: self.reglages.cle.clone(),
            delai: Duration::from_secs(self.reglages.delai.max(10)),
        }
    }

    /// Ouvre un dossier de travail : nouvelle conversation, onglets fermés.
    fn ouvrir(&mut self, dossier: PathBuf) {
        self.session = Some(Arc::new(Session::new(dossier.clone())));
        self.historique = vec![Message::systeme(agent::consignes(&dossier.to_string_lossy()))];
        self.entrees.clear();
        self.onglets.clear();
        self.actif = None;
        self.arbre.clear();
        self.sortie.clear();
        self.statut = format!("Dossier ouvert : {}", dossier.to_string_lossy());
        self.reglages.dossier = Some(dossier);
        let _ = self.reglages.enregistrer();
    }

    fn nouvelle_conversation(&mut self) {
        if let Some(d) = self.session.as_ref().map(|s| s.racine.clone()) {
            self.session = Some(Arc::new(Session::new(d.clone())));
            self.historique = vec![Message::systeme(agent::consignes(&d.to_string_lossy()))];
            self.entrees.clear();
        }
    }

    // ───────────── les onglets ─────────────

    fn ouvrir_fichier(&mut self, chemin: &Path, activer: bool) {
        if let Some(i) = self.onglets.iter().position(|o| o.chemin == chemin) {
            if activer {
                self.actif = Some(i);
            }
            return;
        }
        match Onglet::ouvrir(chemin) {
            Ok(o) => {
                self.onglets.push(o);
                if activer || self.actif.is_none() {
                    self.actif = Some(self.onglets.len() - 1);
                }
            }
            Err(e) => self.statut = format!("✖ {} : {e}", self.relatif(chemin)),
        }
    }

    /// Ouvre un fichier nommé par l'agent (chemin relatif au dossier de travail).
    fn ouvrir_relatif(&mut self, relatif: &str, activer: bool) {
        let Some(racine) = self.session.as_ref().map(|s| s.racine.clone()) else { return };
        if let Ok(c) = outils::chemin_sur(&racine, relatif) {
            if c.is_file() {
                self.ouvrir_fichier(&c, activer);
            }
        }
    }

    fn relatif(&self, chemin: &Path) -> String {
        match self.session.as_ref().and_then(|s| chemin.strip_prefix(&s.racine).ok()) {
            Some(r) => r.to_string_lossy().replace('\\', "/"),
            None => chemin.to_string_lossy().to_string(),
        }
    }

    fn enregistrer(&mut self, i: usize) {
        let Some(o) = self.onglets.get_mut(i) else { return };
        let r = o.enregistrer();
        let nom = self.relatif(&self.onglets[i].chemin);
        self.statut = match r {
            Ok(()) => format!("✔ Enregistré : {nom}"),
            Err(e) => format!("✖ {nom} : {e}"),
        };
        self.arbre.clear();
    }

    fn tout_enregistrer(&mut self) {
        for i in 0..self.onglets.len() {
            if self.onglets[i].texte != self.onglets[i].sur_disque {
                self.enregistrer(i);
            }
        }
    }

    fn fermer(&mut self, i: usize) {
        if i >= self.onglets.len() {
            return;
        }
        self.onglets.remove(i);
        self.actif = match self.actif {
            _ if self.onglets.is_empty() => None,
            Some(a) if a > i || a >= self.onglets.len() => Some(a.saturating_sub(1)),
            a => a,
        };
    }

    /// Une fois par seconde : les onglets suivent le disque (l'agent a pu changer un fichier) et l'arbre se rafraîchit.
    fn coup_d_oeil(&mut self, maintenant: f64) {
        if maintenant - self.dernier_coup_d_oeil < 1.0 {
            return;
        }
        self.dernier_coup_d_oeil = maintenant;
        let mut recharges = vec![];
        for o in &mut self.onglets {
            if o.suivre_le_disque() {
                recharges.push(o.nom());
            }
        }
        if !recharges.is_empty() {
            self.statut = format!("↻ Rechargé depuis le disque : {}", recharges.join(", "));
        }
        self.arbre.clear();
    }

    // ───────────── l'agent ─────────────

    fn envoyer(&mut self) {
        let demande = self.saisie.trim().to_string();
        let Some(session) = self.session.clone() else { return };
        if demande.is_empty() || self.en_cours() {
            return;
        }
        self.saisie.clear();
        self.entrees.push(Entree::Personne(demande.clone()));
        session.arret.store(false, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        self.recepteur = Some(rx);
        self.tour = 0;
        let historique = std::mem::take(&mut self.historique);
        let modele = self.modele();
        std::thread::spawn(move || agent::traiter(&modele as &dyn Modele, &session, historique, demande, &tx));
    }

    fn arreter(&mut self) {
        if let Some(s) = &self.session {
            s.arret.store(true, Ordering::SeqCst);
        }
        if let Some(a) = self.accord.take() {
            let _ = a.reponse.send(Decision::Non);
        }
        self.terminal_arret.store(true, Ordering::SeqCst);
    }

    fn recevoir(&mut self) {
        let Some(rx) = &self.recepteur else { return };
        let mut fini = None;
        let mut a_ouvrir = vec![];
        while let Ok(e) = rx.try_recv() {
            match e {
                Evenement::Reflechit(n) => self.tour = n,
                Evenement::Texte(t) => self.entrees.push(Entree::Agent(t)),
                Evenement::Appel { id, resume } => self.entrees.push(Entree::Outil { id, resume, etat: None, sortie: String::new() }),
                Evenement::Resultat { id, ok, texte } => {
                    for e in self.entrees.iter_mut().rev() {
                        if let Entree::Outil { id: i, etat, sortie, resume } = e {
                            if *i == id {
                                *etat = Some(ok);
                                *sortie = texte;
                                // un fichier écrit ou modifié par l'agent s'ouvre dans l'éditeur
                                if ok && !resume.starts_with("Lire ") {
                                    if let Some(f) = projet::fichier_du_resume(resume) {
                                        a_ouvrir.push(f.to_string());
                                    }
                                }
                                break;
                            }
                        }
                    }
                }
                Evenement::Accord { resume, details, reponse, .. } => self.accord = Some(Accord { resume, details, reponse }),
                Evenement::Erreur(t) => self.entrees.push(Entree::Erreur(t)),
                Evenement::Fini(h) => {
                    fini = Some(h);
                    break;
                }
            }
        }
        if let Some(h) = fini {
            self.historique = h;
            self.recepteur = None;
        }
        if !a_ouvrir.is_empty() {
            self.dernier_coup_d_oeil = 0.0; // relire tout de suite les onglets déjà ouverts
            // on ne change d'onglet que si celui à l'écran n'a pas de modification en cours
            let libre = self.actif.and_then(|a| self.onglets.get(a)).is_none_or(|o| o.texte == o.sur_disque);
            for f in a_ouvrir {
                self.ouvrir_relatif(&f, libre);
            }
        }
    }

    // ───────────── le terminal ─────────────

    fn lancer_commande(&mut self) {
        let ligne = self.ligne.trim().to_string();
        let Some(racine) = self.session.as_ref().map(|s| s.racine.clone()) else { return };
        if ligne.is_empty() || self.terminal.is_some() {
            return;
        }
        if ligne == "clear" || ligne == "cls" {
            self.sortie.clear();
            self.ligne.clear();
            return;
        }
        self.sortie.push_str(&format!("› {ligne}\n"));
        self.ligne.clear();
        self.terminal_arret.store(false, Ordering::SeqCst);
        let arret = self.terminal_arret.clone();
        let (tx, rx) = mpsc::channel();
        self.terminal = Some(rx);
        std::thread::spawn(move || {
            let r = outils::executer(Outil::Commande, &serde_json::json!({ "commande": ligne }), &racine, &arret);
            let _ = tx.send(r);
        });
    }

    fn recevoir_terminal(&mut self) {
        let Some(rx) = &self.terminal else { return };
        if let Ok(r) = rx.try_recv() {
            let t = match r {
                Ok(t) => t,
                Err(e) => format!("✖ {e}"),
            };
            self.sortie.push_str(t.trim_end());
            self.sortie.push_str("\n\n");
            if self.sortie.len() > TERMINAL_MAX {
                let mut coupe = self.sortie.len() - TERMINAL_MAX;
                while !self.sortie.is_char_boundary(coupe) {
                    coupe += 1;
                }
                self.sortie.drain(..coupe);
            }
            self.terminal = None;
            self.dernier_coup_d_oeil = 0.0; // une commande a pu changer des fichiers
        }
    }

    // ───────────── l'écran ─────────────

    fn barre_du_haut(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            ui.label(RichText::new("KORA Dev").strong().size(20.0).color(VIOLET));
            ui.add_space(12.0);
            let nom = self
                .session
                .as_ref()
                .map(|s| s.racine.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| s.racine.to_string_lossy().to_string()))
                .unwrap_or_else(|| "Choisir un dossier…".into());
            let libre = !self.en_cours() && self.modifies() == 0;
            let mut bouton = ui.add_enabled(libre, egui::Button::new(format!("📁 {nom}")));
            if let Some(s) = &self.session {
                bouton = bouton.on_hover_text(s.racine.to_string_lossy());
            }
            if self.modifies() > 0 {
                bouton = bouton.on_disabled_hover_text("Enregistre d'abord les fichiers modifiés");
            }
            if bouton.clicked() {
                if let Some(d) = rfd::FileDialog::new().set_title("Dossier de travail de KORA Dev").pick_folder() {
                    self.ouvrir(d);
                }
            }
            if self.session.is_some() {
                ui.add_space(12.0);
                ui.toggle_value(&mut self.voir_fichiers, "Fichiers");
                ui.toggle_value(&mut self.voir_terminal, "Terminal");
                ui.toggle_value(&mut self.voir_agent, "Agent");
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button("⚙ Réglages").clicked() {
                    self.brouillon = self.reglages.clone();
                    self.message_test.clear();
                    self.voir_reglages = true;
                }
                ui.label(RichText::new(format!("Modèle : {}", self.reglages.modele)).color(DOUX).small());
            });
        });
    }

    fn accueil(&mut self, ui: &mut egui::Ui) {
        ui.vertical_centered(|ui| {
            ui.add_space(ui.available_height() * 0.3);
            ui.label(RichText::new("Bienvenue dans KORA Dev").size(26.0).strong().color(ENCRE));
            ui.add_space(6.0);
            ui.label(RichText::new("Ton éditeur de code, avec un agent qui lit, écrit et teste ton projet, sur ton PC.").color(DOUX));
            ui.add_space(16.0);
            if ui.add(egui::Button::new(RichText::new("📁 Ouvrir un dossier de travail").color(Color32::WHITE)).fill(VIOLET)).clicked() {
                if let Some(d) = rfd::FileDialog::new().pick_folder() {
                    self.ouvrir(d);
                }
            }
        });
    }

    fn explorateur(&mut self, ui: &mut egui::Ui) {
        let Some(racine) = self.session.as_ref().map(|s| s.racine.clone()) else { return };
        ui.horizontal(|ui| {
            ui.label(RichText::new("FICHIERS").small().strong().color(DOUX));
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.small_button("↻").on_hover_text("Rafraîchir").clicked() {
                    self.arbre.clear();
                }
            });
        });
        ui.separator();
        let actif = self.actif.and_then(|a| self.onglets.get(a)).map(|o| o.chemin.clone());
        let mut clic = None;
        egui::ScrollArea::both().auto_shrink([false, false]).show(ui, |ui| {
            arbre(ui, &racine, &mut self.arbre, actif.as_deref(), &mut clic);
        });
        if let Some(c) = clic {
            self.ouvrir_fichier(&c, true);
        }
    }

    fn editeur(&mut self, ui: &mut egui::Ui) {
        // la barre des onglets
        let mut activer = None;
        let mut fermer = None;
        egui::ScrollArea::horizontal().id_salt("onglets").show(ui, |ui| {
            ui.horizontal(|ui| {
                for (i, o) in self.onglets.iter().enumerate() {
                    let marque = match o.etat() {
                        Etat::Propre => "",
                        Etat::Modifie => " ●",
                        Etat::Conflit => " ⚠",
                        Etat::Supprime => " ✖",
                    };
                    let choisi = self.actif == Some(i);
                    egui::Frame::default()
                        .fill(if choisi { Color32::WHITE } else { VIOLET_CLAIR })
                        .corner_radius(egui::CornerRadius { nw: 8, ne: 8, sw: 0, se: 0 })
                        .inner_margin(egui::Margin::symmetric(8, 4))
                        .show(ui, |ui| {
                            let texte = RichText::new(format!("{}{marque}", o.nom())).color(if choisi { VIOLET } else { ENCRE });
                            let r = ui.add(egui::Label::new(if choisi { texte.strong() } else { texte }).sense(egui::Sense::click()));
                            if r.clicked() {
                                activer = Some(i);
                            }
                            if r.middle_clicked() {
                                fermer = Some(i);
                            }
                            r.on_hover_text(self.relatif(&o.chemin));
                            if ui.add(egui::Button::new(RichText::new("×").color(DOUX)).frame(false)).on_hover_text("Fermer").clicked() {
                                fermer = Some(i);
                            }
                        });
                }
            });
        });
        if let Some(i) = activer {
            self.actif = Some(i);
        }
        if let Some(i) = fermer {
            if self.onglets[i].texte != self.onglets[i].sur_disque {
                self.a_fermer = Some(i);
            } else {
                self.fermer(i);
            }
        }

        let Some(i) = self.actif.filter(|&i| i < self.onglets.len()) else {
            ui.vertical_centered(|ui| {
                ui.add_space(ui.available_height() * 0.35);
                ui.label(RichText::new("Aucun fichier ouvert").size(18.0).color(ENCRE));
                ui.label(RichText::new("Choisis un fichier à gauche, ou demande quelque chose à l'agent à droite.").color(DOUX));
            });
            return;
        };

        // les bandeaux : fichier changé par l'agent pendant qu'on le modifiait, ou supprimé
        match self.onglets[i].etat() {
            Etat::Conflit => {
                let mut choix = 0;
                bandeau(ui, |ui| {
                    ui.label(RichText::new("⚠ Ce fichier a changé sur le disque (par l'agent ?) pendant que tu le modifiais.").color(ENCRE));
                    if ui.button("Reprendre la version du disque").clicked() {
                        choix = 1;
                    }
                    if ui.button("Garder ma version").clicked() {
                        choix = 2;
                    }
                });
                match choix {
                    1 => self.onglets[i].reprendre_le_disque(),
                    2 => self.onglets[i].conflit = false,
                    _ => {}
                }
            }
            Etat::Supprime => bandeau(ui, |ui| {
                ui.label(RichText::new("✖ Ce fichier n'existe plus sur le disque. Ctrl+S le recrée.").color(ENCRE));
            }),
            _ => {}
        }

        // le code, avec les numéros de ligne et la coloration
        let langue = projet::langage(&self.onglets[i].chemin);
        let taille = egui::TextStyle::Monospace.resolve(ui.style()).size;
        let theme = CodeTheme::light(taille);
        let mut layouter = |ui: &egui::Ui, buf: &dyn egui::TextBuffer, _largeur: f32| {
            let mut job = highlight(ui.ctx(), ui.style(), &theme, buf.as_str(), langue);
            job.wrap.max_width = f32::INFINITY; // pas de retour à la ligne automatique dans le code
            ui.fonts_mut(|f| f.layout_job(job))
        };
        let o = &mut self.onglets[i];
        let lignes = o.texte.split('\n').count().max(1);
        let numeros: String = (1..=lignes).map(|n| format!("{n}\n")).collect();
        egui::Frame::default().fill(Color32::WHITE).corner_radius(egui::CornerRadius { nw: 0, ne: 8, sw: 8, se: 8 }).show(ui, |ui| {
            egui::ScrollArea::both().id_salt(&o.chemin).auto_shrink([false, false]).show(ui, |ui| {
                ui.horizontal_top(|ui| {
                    ui.spacing_mut().item_spacing.x = 0.0;
                    egui::Frame::default().inner_margin(egui::Margin { left: 8, right: 8, top: 2, bottom: 2 }).show(ui, |ui| {
                        ui.add(egui::Label::new(RichText::new(numeros.trim_end()).monospace().color(Color32::from_gray(160))).selectable(false));
                    });
                    ui.add(
                        egui::TextEdit::multiline(&mut o.texte)
                            .code_editor()
                            .frame(egui::Frame::NONE)
                            .desired_width(f32::INFINITY)
                            .desired_rows(lignes.max(30))
                            .lock_focus(true)
                            .layouter(&mut layouter),
                    );
                });
            });
        });
    }

    fn barre_d_etat(&self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            let couleur = if self.statut.starts_with('✖') { ROUGE } else { DOUX };
            ui.label(RichText::new(&self.statut).small().color(couleur));
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if let Some(o) = self.actif.and_then(|a| self.onglets.get(a)) {
                    ui.label(RichText::new(projet::langage(&o.chemin)).small().color(DOUX));
                    ui.label(RichText::new(self.relatif(&o.chemin)).small().color(DOUX));
                }
            });
        });
    }

    fn terminal(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            ui.label(RichText::new("TERMINAL").small().strong().color(DOUX));
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.small_button("Effacer").clicked() {
                    self.sortie.clear();
                }
                if self.terminal.is_some() {
                    if ui.small_button(RichText::new("■ Arrêter").color(ROUGE)).clicked() {
                        self.terminal_arret.store(true, Ordering::SeqCst);
                    }
                    ui.spinner();
                }
            });
        });
        // la ligne de commande en bas, la sortie au-dessus : deux panneaux, pour que le terminal garde sa taille
        let fond = |nw: u8, sw: u8| egui::Frame::default().fill(TERMINAL).corner_radius(egui::CornerRadius { nw, ne: nw, sw, se: sw }).inner_margin(8.0);
        egui::Panel::bottom("ligne_terminal").frame(fond(0, 8)).show_separator_line(false).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(RichText::new("›").monospace().strong().color(Color32::from_rgb(0xB8, 0xA4, 0xFF)));
                let r = ui.add_enabled(
                    self.terminal.is_none(),
                    egui::TextEdit::singleline(&mut self.ligne)
                        .id_salt("ligne")
                        .font(egui::TextStyle::Monospace)
                        .text_color(Color32::WHITE)
                        .background_color(Color32::from_rgb(0x2C, 0x22, 0x4A))
                        .hint_text("Tape une commande (ex. cargo test, npm run dev, python main.py) puis Entrée")
                        .desired_width(f32::INFINITY),
                );
                if r.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                    self.lancer_commande();
                    r.request_focus();
                }
            });
        });
        egui::CentralPanel::default().frame(fond(8, 0)).show(ui, |ui| {
            egui::ScrollArea::vertical().id_salt("terminal").auto_shrink([false, false]).stick_to_bottom(true).show(ui, |ui| {
                ui.add(egui::Label::new(RichText::new(&self.sortie).monospace().color(Color32::from_rgb(0xE8, 0xE2, 0xFF))).wrap());
            });
        });
    }

    fn conversation(&mut self, ui: &mut egui::Ui) {
        let mut a_ouvrir = None;
        egui::ScrollArea::vertical().id_salt("conversation").auto_shrink([false, false]).stick_to_bottom(true).show(ui, |ui| {
            ui.set_width(ui.available_width());
            if self.entrees.is_empty() {
                ui.add_space(20.0);
                ui.vertical_centered(|ui| {
                    ui.label(RichText::new("Que veux-tu faire dans ce projet ?").size(18.0).strong().color(ENCRE));
                    ui.label(RichText::new("Ex. : « Explique-moi ce projet », « Corrige les tests qui échouent », « Ajoute un bouton… »").color(DOUX));
                });
            }
            for e in &mut self.entrees {
                ui.add_space(6.0);
                match e {
                    Entree::Personne(t) => {
                        ui.with_layout(egui::Layout::right_to_left(egui::Align::Min), |ui| {
                            egui::Frame::default().fill(VIOLET).corner_radius(14.0).inner_margin(10.0).show(ui, |ui| {
                                ui.set_max_width(ui.available_width() * 0.85);
                                ui.label(RichText::new(t.as_str()).color(Color32::WHITE));
                            });
                        });
                    }
                    Entree::Agent(t) => {
                        egui::Frame::default().fill(Color32::WHITE).corner_radius(14.0).inner_margin(10.0).show(ui, |ui| {
                            ui.set_max_width(ui.available_width());
                            ui.label(RichText::new(t.as_str()).color(ENCRE));
                        });
                    }
                    Entree::Outil { id, resume, etat, sortie } => {
                        let (signe, couleur) = match etat {
                            None => ("…", DOUX),
                            Some(true) => ("✔", VERT),
                            Some(false) => ("✖", ROUGE),
                        };
                        egui::Frame::default().fill(VIOLET_CLAIR).corner_radius(10.0).inner_margin(6.0).show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            if let Some(f) = projet::fichier_du_resume(resume) {
                                if ui.add(egui::Button::new(RichText::new("Ouvrir dans l'éditeur").small().color(VIOLET)).frame(false)).clicked() {
                                    a_ouvrir = Some(f.to_string());
                                }
                            }
                            egui::CollapsingHeader::new(RichText::new(format!("{signe}  {resume}")).color(couleur).monospace())
                                .id_salt(id.as_str())
                                .default_open(false)
                                .show(ui, |ui| {
                                    let mut texte = sortie.as_str();
                                    egui::ScrollArea::vertical().max_height(260.0).id_salt(format!("s{id}")).show(ui, |ui| {
                                        ui.add(egui::TextEdit::multiline(&mut texte).code_editor().desired_width(f32::INFINITY));
                                    });
                                });
                        });
                    }
                    Entree::Erreur(t) => {
                        ui.label(RichText::new(format!("⚠ {t}")).color(ROUGE));
                    }
                }
            }
            if self.en_cours() && self.accord.is_none() {
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label(RichText::new(format!("KORA Dev réfléchit… (étape {})", self.tour.max(1))).color(DOUX));
                });
            }
        });
        if let Some(f) = a_ouvrir {
            self.ouvrir_relatif(&f, true);
        }
    }

    fn saisie(&mut self, ui: &mut egui::Ui) {
        let n = self.modifies();
        if n > 0 {
            bandeau(ui, |ui| {
                let s = if n > 1 { "s" } else { "" };
                ui.label(RichText::new(format!("{n} fichier{s} non enregistré{s} : l'agent voit la version du disque.")).small().color(ENCRE));
                if ui.small_button("Tout enregistrer").clicked() {
                    self.tout_enregistrer();
                }
            });
        }
        let reponse = ui.add_enabled(
            !self.en_cours(),
            egui::TextEdit::multiline(&mut self.saisie)
                .id_salt("saisie")
                .hint_text("Demande quelque chose à KORA Dev… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)")
                .desired_rows(3)
                .desired_width(f32::INFINITY),
        );
        if reponse.has_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter) && !i.modifiers.shift) {
            // la touche Entrée a ajouté un retour à la ligne : on l'enlève avant d'envoyer
            while self.saisie.ends_with('\n') {
                self.saisie.pop();
            }
            self.envoyer();
            reponse.request_focus();
        }
        ui.horizontal(|ui| {
            if ui.add_enabled(!self.en_cours(), egui::Button::new("＋ Nouvelle conversation").small()).clicked() {
                self.nouvelle_conversation();
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if self.en_cours() {
                    if ui.add(egui::Button::new(RichText::new("■ Arrêter").color(Color32::WHITE)).fill(ROUGE)).clicked() {
                        self.arreter();
                    }
                } else if ui
                    .add_enabled(!self.saisie.trim().is_empty(), egui::Button::new(RichText::new("Envoyer ➤").color(Color32::WHITE)).fill(VIOLET))
                    .clicked()
                {
                    self.envoyer();
                }
            });
        });
    }

    fn fenetre_fermeture(&mut self, ctx: &egui::Context) {
        let Some(i) = self.a_fermer.filter(|&i| i < self.onglets.len()) else {
            self.a_fermer = None;
            return;
        };
        let mut choix = 0;
        egui::Modal::new(egui::Id::unique("fermeture")).show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(RichText::new(format!("Enregistrer {} avant de le fermer ?", self.onglets[i].nom())).strong().size(16.0).color(ENCRE));
            ui.label(RichText::new("Sinon, tes modifications seront perdues.").color(DOUX));
            ui.add_space(10.0);
            ui.horizontal(|ui| {
                if ui.add(egui::Button::new(RichText::new("Enregistrer").color(Color32::WHITE)).fill(VIOLET)).clicked() {
                    choix = 1;
                }
                if ui.add(egui::Button::new(RichText::new("Ne pas enregistrer").color(ROUGE))).clicked() {
                    choix = 2;
                }
                if ui.button("Annuler").clicked() {
                    choix = 3;
                }
            });
        });
        match choix {
            1 => {
                self.enregistrer(i);
                if self.onglets[i].texte == self.onglets[i].sur_disque {
                    self.fermer(i);
                }
                self.a_fermer = None;
            }
            2 => {
                self.fermer(i);
                self.a_fermer = None;
            }
            3 => self.a_fermer = None,
            _ => {}
        }
    }

    fn fenetre_accord(&mut self, ctx: &egui::Context) {
        let Some(accord) = &self.accord else { return };
        let mut decision = None;
        egui::Modal::new(egui::Id::unique("accord")).show(ctx, |ui| {
            ui.set_width(620.0);
            ui.label(RichText::new("KORA Dev demande ton accord").strong().size(17.0).color(ENCRE));
            ui.add_space(4.0);
            ui.label(RichText::new(&accord.resume).monospace().color(VIOLET));
            if !accord.details.is_empty() {
                ui.add_space(6.0);
                egui::Frame::default().fill(Color32::WHITE).corner_radius(8.0).inner_margin(8.0).show(ui, |ui| {
                    egui::ScrollArea::vertical().max_height(360.0).show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        // les lignes retirées en rouge, les lignes ajoutées en vert
                        for ligne in accord.details.lines() {
                            let couleur = if ligne.starts_with("- ") { ROUGE } else if ligne.starts_with("+ ") { VERT } else { ENCRE };
                            ui.label(RichText::new(ligne).monospace().color(couleur));
                        }
                    });
                });
            }
            ui.add_space(10.0);
            ui.horizontal(|ui| {
                if ui.add(egui::Button::new(RichText::new("Autoriser").color(Color32::WHITE)).fill(VIOLET)).clicked() {
                    decision = Some(Decision::Oui);
                }
                if ui.button("Toujours autoriser cet outil (cette session)").clicked() {
                    decision = Some(Decision::Toujours);
                }
                if ui.add(egui::Button::new(RichText::new("Refuser").color(ROUGE))).clicked() {
                    decision = Some(Decision::Non);
                }
            });
        });
        if let Some(d) = decision {
            if let Some(a) = self.accord.take() {
                let _ = a.reponse.send(d);
            }
        }
    }

    fn fenetre_reglages(&mut self, ctx: &egui::Context) {
        if !self.voir_reglages {
            return;
        }
        if let Some(rx) = &self.test_connexion {
            if let Ok(r) = rx.try_recv() {
                self.message_test = match r {
                    Ok(t) => format!("✔ Le modèle répond : {}", t.chars().take(120).collect::<String>()),
                    Err(e) => format!("✖ {e}"),
                };
                self.test_connexion = None;
            }
        }
        let mut fermer = false;
        egui::Modal::new(egui::Id::unique("reglages")).show(ctx, |ui| {
            ui.set_width(520.0);
            ui.label(RichText::new("Réglages du modèle").strong().size(17.0).color(ENCRE));
            ui.label(
                RichText::new("KORA Dev parle à un serveur compatible OpenAI (Ollama, llama.cpp, LM Studio, service KORA…).")
                    .color(DOUX)
                    .small(),
            );
            ui.add_space(8.0);
            egui::Grid::new("grille").num_columns(2).spacing([10.0, 8.0]).show(ui, |ui| {
                ui.label("Adresse");
                ui.add(egui::TextEdit::singleline(&mut self.brouillon.adresse).desired_width(340.0));
                ui.end_row();
                ui.label("Modèle");
                ui.add(egui::TextEdit::singleline(&mut self.brouillon.modele).desired_width(340.0));
                ui.end_row();
                ui.label("Clé d'API");
                ui.add(egui::TextEdit::singleline(&mut self.brouillon.cle).password(true).hint_text("facultative").desired_width(340.0));
                ui.end_row();
                ui.label("Délai (s)");
                ui.add(egui::DragValue::new(&mut self.brouillon.delai).range(10..=3600));
                ui.end_row();
            });
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                let en_test = self.test_connexion.is_some();
                if ui.add_enabled(!en_test, egui::Button::new("Tester la connexion")).clicked() {
                    let modele = ServeurCompatible {
                        adresse: self.brouillon.adresse.clone(),
                        modele: self.brouillon.modele.clone(),
                        cle: self.brouillon.cle.clone(),
                        delai: Duration::from_secs(self.brouillon.delai.max(10)),
                    };
                    let (tx, rx) = mpsc::channel();
                    self.test_connexion = Some(rx);
                    self.message_test = "Test en cours…".into();
                    std::thread::spawn(move || {
                        let r = modele.repondre(&[Message::personne("Réponds seulement : OK")], &[]).map(|r| r.texte);
                        let _ = tx.send(r);
                    });
                }
                if en_test {
                    ui.spinner();
                }
            });
            if !self.message_test.is_empty() {
                let couleur = if self.message_test.starts_with('✖') { ROUGE } else { DOUX };
                ui.label(RichText::new(&self.message_test).color(couleur).small());
            }
            ui.add_space(10.0);
            ui.horizontal(|ui| {
                if ui.add(egui::Button::new(RichText::new("Enregistrer").color(Color32::WHITE)).fill(VIOLET)).clicked() {
                    let dossier = self.reglages.dossier.clone();
                    self.reglages = self.brouillon.clone();
                    self.reglages.dossier = dossier;
                    if let Err(e) = self.reglages.enregistrer() {
                        self.message_test = format!("✖ Réglages non enregistrés : {e}");
                    } else {
                        fermer = true;
                    }
                }
                if ui.button("Annuler").clicked() {
                    fermer = true;
                }
                if ui.button("Valeurs par défaut").clicked() {
                    self.brouillon = Reglages { dossier: self.reglages.dossier.clone(), ..Reglages::default() };
                }
            });
        });
        if fermer {
            self.voir_reglages = false;
        }
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        self.recevoir();
        self.recevoir_terminal();
        if self.en_cours() || self.test_connexion.is_some() || self.terminal.is_some() {
            ctx.request_repaint_after(Duration::from_millis(100));
        }
        if self.session.is_some() {
            self.coup_d_oeil(ctx.input(|i| i.time));
            ctx.request_repaint_after(Duration::from_secs(1));
            // Ctrl+S : enregistrer l'onglet à l'écran
            if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::S)) {
                if let Some(a) = self.actif {
                    self.enregistrer(a);
                }
            }
        }
        let blanc = egui::Frame::default().fill(Color32::WHITE).inner_margin(10.0);
        egui::Panel::top("haut").frame(blanc).show(ui, |ui| self.barre_du_haut(ui));
        if self.session.is_none() {
            egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND)).show(ui, |ui| self.accueil(ui));
        } else {
            egui::Panel::bottom("etat").frame(egui::Frame::default().fill(Color32::WHITE).inner_margin(egui::Margin::symmetric(10, 3))).show(ui, |ui| {
                self.barre_d_etat(ui)
            });
            if self.voir_agent {
                egui::Panel::right("agent").resizable(true).default_size(420.0).size_range(300.0..=900.0).frame(blanc).show(ui, |ui| {
                    ui.label(RichText::new("AGENT KORA").small().strong().color(DOUX));
                    ui.separator();
                    egui::Panel::bottom("saisie").frame(egui::Frame::default().inner_margin(egui::Margin { left: 0, right: 0, top: 8, bottom: 0 })).show(ui, |ui| {
                        self.saisie(ui)
                    });
                    egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND).corner_radius(10.0).inner_margin(8.0)).show(ui, |ui| {
                        self.conversation(ui)
                    });
                });
            }
            if self.voir_fichiers {
                egui::Panel::left("fichiers").resizable(true).default_size(240.0).size_range(150.0..=500.0).frame(blanc).show(ui, |ui| self.explorateur(ui));
            }
            if self.voir_terminal {
                egui::Panel::bottom("terminal").resizable(true).default_size(200.0).size_range(100.0..=600.0).frame(blanc).show(ui, |ui| self.terminal(ui));
            }
            egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND).inner_margin(egui::Margin { left: 8, right: 8, top: 6, bottom: 0 })).show(ui, |ui| {
                self.editeur(ui)
            });
        }
        self.fenetre_fermeture(&ctx);
        self.fenetre_accord(&ctx);
        self.fenetre_reglages(&ctx);
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.arreter();
    }
}

/// L'arbre des fichiers, dossier par dossier (chaque dossier n'est lu que quand on l'ouvre).
fn arbre(ui: &mut egui::Ui, dossier: &Path, cache: &mut HashMap<PathBuf, Vec<Element>>, actif: Option<&Path>, clic: &mut Option<PathBuf>) {
    let elements = cache.entry(dossier.to_path_buf()).or_insert_with(|| projet::enfants(dossier)).clone();
    for e in elements {
        if e.dossier {
            let lourd = projet::dossier_lourd(&e.nom);
            let titre = RichText::new(format!("📁 {}", e.nom)).color(if lourd { Color32::from_gray(150) } else { ENCRE });
            egui::CollapsingHeader::new(titre).id_salt(&e.chemin).default_open(false).show(ui, |ui| {
                arbre(ui, &e.chemin, cache, actif, clic);
            });
        } else {
            let choisi = actif == Some(e.chemin.as_path());
            let texte = RichText::new(format!("   {}", e.nom)).color(if choisi { VIOLET } else { ENCRE });
            if ui.selectable_label(choisi, texte).clicked() {
                *clic = Some(e.chemin.clone());
            }
        }
    }
}

/// Un bandeau d'avertissement jaune pâle.
fn bandeau(ui: &mut egui::Ui, contenu: impl FnOnce(&mut egui::Ui)) {
    egui::Frame::default().fill(AMBRE).corner_radius(8.0).inner_margin(egui::Margin::symmetric(10, 6)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal_wrapped(contenu);
    });
    ui.add_space(4.0);
}

fn style(ctx: &egui::Context) {
    ctx.set_theme(egui::Theme::Light);
    ctx.all_styles_mut(|s| {
        s.visuals.selection.bg_fill = Color32::from_rgb(0xDD, 0xD3, 0xFF);
        s.visuals.selection.stroke = egui::Stroke::new(1.0, VIOLET);
        s.visuals.hyperlink_color = VIOLET;
        s.visuals.panel_fill = FOND;
        s.spacing.item_spacing = egui::vec2(8.0, 6.0);
        s.spacing.button_padding = egui::vec2(12.0, 6.0);
        for f in s.text_styles.values_mut() {
            f.size *= 1.08;
        }
    });
}

fn icone() -> Option<egui::IconData> {
    let img = image::load_from_memory(include_bytes!("../assets/icone.png")).ok()?.to_rgba8();
    let (width, height) = img.dimensions();
    Some(egui::IconData { rgba: img.into_raw(), width, height })
}

fn options(renderer: eframe::Renderer) -> eframe::NativeOptions {
    let mut viewport = egui::ViewportBuilder::default().with_title("KORA Dev").with_inner_size([1360.0, 840.0]).with_min_inner_size([820.0, 560.0]);
    if let Some(i) = icone() {
        viewport = viewport.with_icon(i);
    }
    eframe::NativeOptions { viewport, renderer, ..Default::default() }
}

/// Le rendu par la carte graphique (wgpu : DirectX 12 / Vulkan) ; s'il ne démarre pas (vieux PC, pilote absent),
/// on réessaie en OpenGL. KORA_RENDU=gl force OpenGL.
fn main() -> eframe::Result<()> {
    let lancer = |r| eframe::run_native("KORA Dev", options(r), Box::new(|cc| Ok(Box::new(App::new(cc)))));
    if std::env::var("KORA_RENDU").is_ok_and(|v| v == "gl") {
        return lancer(eframe::Renderer::Glow);
    }
    match lancer(eframe::Renderer::Wgpu) {
        Err(e) => {
            eprintln!("KORA Dev : rendu wgpu impossible ({e}), passage à OpenGL");
            lancer(eframe::Renderer::Glow)
        }
        ok => ok,
    }
}
