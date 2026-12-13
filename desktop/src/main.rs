// KORA Dev : la fenêtre de l'agent de développement (egui).
#![cfg_attr(windows, windows_subsystem = "windows")] // pas de console noire sous Windows

use eframe::egui;
use egui::{Color32, RichText};
use kora_dev::agent::{self, Decision, Evenement, Session};
use kora_dev::modele::{Message, Modele, ServeurCompatible};
use kora_dev::reglages::Reglages;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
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
    historique: Vec<Message>,
    entrees: Vec<Entree>,
    saisie: String,
    recepteur: Option<Receiver<Evenement>>,
    tour: usize,
    accord: Option<Accord>,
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
        };
        if let Some(d) = app.reglages.dossier.clone().filter(|d| d.is_dir()) {
            app.ouvrir(d);
        }
        app
    }

    fn en_cours(&self) -> bool {
        self.recepteur.is_some()
    }

    fn modele(&self) -> ServeurCompatible {
        ServeurCompatible {
            adresse: self.reglages.adresse.clone(),
            modele: self.reglages.modele.clone(),
            cle: self.reglages.cle.clone(),
            delai: Duration::from_secs(self.reglages.delai.max(10)),
        }
    }

    fn ouvrir(&mut self, dossier: PathBuf) {
        self.session = Some(Arc::new(Session::new(dossier.clone())));
        self.historique = vec![Message::systeme(agent::consignes(&dossier.to_string_lossy()))];
        self.entrees.clear();
        self.reglages.dossier = Some(dossier);
        let _ = self.reglages.enregistrer();
    }

    fn nouvelle_conversation(&mut self) {
        if let Some(d) = self.session.as_ref().map(|s| s.racine.clone()) {
            self.ouvrir(d);
        }
    }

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
    }

    fn recevoir(&mut self) {
        let Some(rx) = &self.recepteur else { return };
        let mut fini = None;
        while let Ok(e) = rx.try_recv() {
            match e {
                Evenement::Reflechit(n) => self.tour = n,
                Evenement::Texte(t) => self.entrees.push(Entree::Agent(t)),
                Evenement::Appel { id, resume } => self.entrees.push(Entree::Outil { id, resume, etat: None, sortie: String::new() }),
                Evenement::Resultat { id, ok, texte } => {
                    for e in self.entrees.iter_mut().rev() {
                        if let Entree::Outil { id: i, etat, sortie, .. } = e {
                            if *i == id {
                                *etat = Some(ok);
                                *sortie = texte;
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
    }

    fn barre_du_haut(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            ui.label(RichText::new("KORA Dev").strong().size(20.0).color(VIOLET));
            ui.add_space(12.0);
            let nom = self
                .session
                .as_ref()
                .map(|s| s.racine.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| s.racine.to_string_lossy().to_string()))
                .unwrap_or_else(|| "Choisir un dossier…".into());
            let bouton = ui.add_enabled(!self.en_cours(), egui::Button::new(format!("📁 {nom}")));
            let bouton = match &self.session {
                Some(s) => bouton.on_hover_text(s.racine.to_string_lossy()),
                None => bouton,
            };
            if bouton.clicked() {
                if let Some(d) = rfd::FileDialog::new().set_title("Dossier de travail de KORA Dev").pick_folder() {
                    self.ouvrir(d);
                }
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button("⚙ Réglages").clicked() {
                    self.brouillon = self.reglages.clone();
                    self.message_test.clear();
                    self.voir_reglages = true;
                }
                if ui.add_enabled(!self.en_cours() && self.session.is_some(), egui::Button::new("＋ Nouvelle conversation")).clicked() {
                    self.nouvelle_conversation();
                }
                ui.label(RichText::new(format!("Modèle : {}", self.reglages.modele)).color(DOUX).small());
            });
        });
    }

    fn conversation(&mut self, ui: &mut egui::Ui) {
        if self.session.is_none() {
            ui.vertical_centered(|ui| {
                ui.add_space(ui.available_height() * 0.3);
                ui.label(RichText::new("Bienvenue dans KORA Dev").size(24.0).strong().color(ENCRE));
                ui.add_space(6.0);
                ui.label(RichText::new("L'agent qui lit, écrit et teste ton code, sur ton PC.").color(DOUX));
                ui.add_space(16.0);
                if ui.add(egui::Button::new(RichText::new("📁 Choisir un dossier de travail").color(Color32::WHITE)).fill(VIOLET)).clicked() {
                    if let Some(d) = rfd::FileDialog::new().pick_folder() {
                        self.ouvrir(d);
                    }
                }
            });
            return;
        }
        egui::ScrollArea::vertical().auto_shrink([false, false]).stick_to_bottom(true).show(ui, |ui| {
            ui.set_width(ui.available_width());
            if self.entrees.is_empty() {
                ui.add_space(30.0);
                ui.vertical_centered(|ui| {
                    ui.label(RichText::new("Que veux-tu faire dans ce projet ?").size(20.0).strong().color(ENCRE));
                    ui.label(RichText::new("Ex. : « Explique-moi ce projet », « Corrige les tests qui échouent », « Ajoute un bouton… »").color(DOUX));
                });
            }
            for e in &mut self.entrees {
                ui.add_space(6.0);
                match e {
                    Entree::Personne(t) => {
                        ui.with_layout(egui::Layout::right_to_left(egui::Align::Min), |ui| {
                            egui::Frame::default().fill(VIOLET).corner_radius(14.0).inner_margin(10.0).show(ui, |ui| {
                                ui.set_max_width(ui.available_width() * 0.75);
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
    }

    fn saisie(&mut self, ui: &mut egui::Ui) {
        let actif = self.session.is_some();
        ui.horizontal(|ui| {
            let largeur = ui.available_width() - 110.0;
            let reponse = ui.add_enabled(
                actif && !self.en_cours(),
                egui::TextEdit::multiline(&mut self.saisie)
                    .hint_text("Demande quelque chose à KORA Dev… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)")
                    .desired_rows(2)
                    .desired_width(largeur),
            );
            let entree = reponse.has_focus()
                && ui.input(|i| i.key_pressed(egui::Key::Enter) && !i.modifiers.shift);
            if entree {
                // la touche Entrée a ajouté un retour à la ligne : on l'enlève avant d'envoyer
                while self.saisie.ends_with('\n') {
                    self.saisie.pop();
                }
                self.envoyer();
                reponse.request_focus();
            }
            if self.en_cours() {
                if ui.add_sized([100.0, 40.0], egui::Button::new(RichText::new("■ Arrêter").color(Color32::WHITE)).fill(ROUGE)).clicked() {
                    self.arreter();
                }
            } else if ui
                .add_enabled_ui(actif && !self.saisie.trim().is_empty(), |ui| {
                    ui.add_sized([100.0, 40.0], egui::Button::new(RichText::new("Envoyer ➤").color(Color32::WHITE)).fill(VIOLET))
                })
                .inner
                .clicked()
            {
                self.envoyer();
            }
        });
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
        if self.en_cours() || self.test_connexion.is_some() {
            ctx.request_repaint_after(Duration::from_millis(100));
        }
        egui::Panel::top("haut").frame(egui::Frame::default().fill(Color32::WHITE).inner_margin(10.0)).show(ui, |ui| {
            self.barre_du_haut(ui);
        });
        egui::Panel::bottom("bas").frame(egui::Frame::default().fill(Color32::WHITE).inner_margin(10.0)).show(ui, |ui| {
            self.saisie(ui);
        });
        egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND).inner_margin(14.0)).show(ui, |ui| {
            self.conversation(ui);
        });
        self.fenetre_accord(&ctx);
        self.fenetre_reglages(&ctx);
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.arreter();
    }
}

fn style(ctx: &egui::Context) {
    ctx.set_theme(egui::Theme::Light);
    ctx.all_styles_mut(|s| {
        s.visuals.selection.bg_fill = VIOLET;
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
    let mut viewport = egui::ViewportBuilder::default().with_title("KORA Dev").with_inner_size([980.0, 760.0]).with_min_inner_size([560.0, 480.0]);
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
