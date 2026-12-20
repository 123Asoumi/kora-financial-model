// KORA Dev : l'agent de programmation de KORA pour PC (egui).
// Une conversation au centre ; les projets et leurs conversations à gauche ; les fichiers et le terminal à la demande.
#![cfg_attr(windows, windows_subsystem = "windows")] // pas de console noire sous Windows

use eframe::egui;
use egui::{Align, Color32, CornerRadius, FontFamily, Layout, Margin, RichText, Sense, Stroke, Vec2};
use egui_extras::syntax_highlighting::{highlight, CodeTheme};
use kora_dev::agent::{self, Decision, Evenement, Session};
use kora_dev::conversations::{self, Conversation, Ligne};
use kora_dev::modele::{Message, Modele, ServeurCompatible};
use kora_dev::mouvement::{self, duree, Etat as Allure};
use kora_dev::outils::{self, Outil};
use kora_dev::projet::{self, Element, Etat, Onglet};
use kora_dev::reglages::Reglages;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::time::Duration;

// Les couleurs de KORA (web/theme.css)
const VIOLET: Color32 = Color32::from_rgb(0x5B, 0x2F, 0xD6);
const VIOLET_FONCE: Color32 = Color32::from_rgb(0x4A, 0x22, 0xBD);
const VIOLET_CLAIR: Color32 = Color32::from_rgb(0xEF, 0xE9, 0xFF);
const FOND: Color32 = Color32::from_rgb(0xF6, 0xF3, 0xFF);
const ENCRE: Color32 = Color32::from_rgb(0x1E, 0x15, 0x35);
const ENCRE_2: Color32 = Color32::from_rgb(0x4A, 0x41, 0x63);
const DOUX: Color32 = Color32::from_rgb(0x5E, 0x54, 0x78);
const DISCRET: Color32 = Color32::from_rgb(0x6B, 0x62, 0x83);
const ROUGE: Color32 = Color32::from_rgb(0xD9, 0x2D, 0x20);
const VERT: Color32 = Color32::from_rgb(0x0B, 0x7A, 0x43);
const MEFIANCE: Color32 = Color32::from_rgb(0xC2, 0x5E, 0x00);
const AMBRE: Color32 = Color32::from_rgb(0xFF, 0xF4, 0xD6);
const TERMINAL: Color32 = Color32::from_rgb(0x1E, 0x15, 0x35);
const LIGNE: Color32 = Color32::from_rgb(0xE6, 0xE1, 0xEF); // l'encre à 10 % sur le fond
const ROUGE_FOND: Color32 = Color32::from_rgb(0xFD, 0xEC, 0xEA);
const VERT_FOND: Color32 = Color32::from_rgb(0xE3, 0xF5, 0xEB);

/// Ce que le terminal garde à l'écran, au plus.
const TERMINAL_MAX: usize = 200_000;
/// Conversations montrées par projet avant « Voir tout ».
const PAR_PROJET: usize = 5;

const IDEES: [&str; 4] =
    ["Explique-moi ce projet", "Corrige les tests qui échouent", "Ajoute une page de connexion", "Relis mon dernier commit"];

fn semi() -> FontFamily {
    FontFamily::Name("semi".into())
}
fn extra() -> FontFamily {
    FontFamily::Name("extra".into())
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
    joignable: Option<bool>,
    verif_joignable: Option<Receiver<bool>>,
    mascotte: Option<egui::TextureHandle>,
    // les conversations
    dossier_conversations: Option<PathBuf>,
    toutes: Vec<Conversation>,
    recherche: String,
    projets_ouverts: HashSet<PathBuf>,
    // la conversation à l'écran
    session: Option<Arc<Session>>,
    conv: Option<Conversation>,
    lignes: Vec<Ligne>,
    saisie: String,
    recepteur: Option<Receiver<Evenement>>,
    tour: usize,
    accord: Option<Accord>,
    details_ouverts: HashSet<String>,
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
    // les animations (mouvement.rs) : quand chaque ligne du fil, la demande d'accord et l'accueil sont apparus
    apparitions: Vec<f64>,
    accord_depuis: Option<f64>,
    accueil_depuis: Option<f64>,
}

impl App {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        style(&cc.egui_ctx);
        let mascotte = image::load_from_memory(include_bytes!("../assets/korachoupi.png")).ok().map(|i| {
            let i = i.to_rgba8();
            let image = egui::ColorImage::from_rgba_unmultiplied([i.width() as usize, i.height() as usize], &i);
            cc.egui_ctx.load_texture("korachoupi", image, egui::TextureOptions::LINEAR)
        });
        let reglages = Reglages::charger();
        let dossier_conversations = conversations::dossier();
        let toutes = dossier_conversations.as_deref().map(conversations::lister).unwrap_or_default();
        let mut app = App {
            brouillon: reglages.clone(),
            reglages,
            voir_reglages: false,
            test_connexion: None,
            message_test: String::new(),
            joignable: None,
            verif_joignable: None,
            mascotte,
            dossier_conversations,
            toutes,
            recherche: String::new(),
            projets_ouverts: HashSet::new(),
            session: None,
            conv: None,
            lignes: vec![],
            saisie: String::new(),
            recepteur: None,
            tour: 0,
            accord: None,
            details_ouverts: HashSet::new(),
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
            voir_fichiers: false,
            voir_terminal: false,
            apparitions: vec![],
            accord_depuis: None,
            accueil_depuis: None,
        };
        calmer(&cc.egui_ctx, app.reglages.calme);
        // les projets des conversations gardées s'ajoutent à la liste
        for c in app.toutes.clone() {
            if !app.reglages.projets.contains(&c.projet) {
                app.reglages.projets.push(c.projet);
            }
        }
        app.reglages.projets.retain(|p| p.is_dir());
        if let Some(d) = app.reglages.dossier.clone().filter(|d| d.is_dir()) {
            app.demarrer(d);
        }
        app.verifier_le_modele();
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

    fn racine(&self) -> Option<PathBuf> {
        self.session.as_ref().map(|s| s.racine.clone())
    }

    fn verifier_le_modele(&mut self) {
        let m = self.modele();
        let (tx, rx) = mpsc::channel();
        self.verif_joignable = Some(rx);
        std::thread::spawn(move || {
            let _ = tx.send(m.joignable());
        });
    }

    /// Change de projet si besoin. Faux si c'est impossible (fichiers modifiés non enregistrés).
    fn aller_au_projet(&mut self, projet: &Path) -> bool {
        if self.racine().as_deref() == Some(projet) {
            return true;
        }
        if self.modifies() > 0 {
            self.statut = "✖ Enregistre d'abord les fichiers modifiés".into();
            self.voir_fichiers = true;
            return false;
        }
        self.onglets.clear();
        self.actif = None;
        self.arbre.clear();
        self.sortie.clear();
        self.reglages.projets.retain(|p| p != projet);
        self.reglages.projets.insert(0, projet.to_path_buf());
        self.reglages.dossier = Some(projet.to_path_buf());
        let _ = self.reglages.enregistrer();
        true
    }

    /// Une nouvelle conversation dans ce projet.
    fn demarrer(&mut self, projet: PathBuf) {
        if self.en_cours() || !self.aller_au_projet(&projet) {
            return;
        }
        self.session = Some(Arc::new(Session::new(projet.clone())));
        let systeme = Message::systeme(agent::consignes(&projet.to_string_lossy()));
        self.conv = Some(Conversation::nouvelle(projet, vec![systeme]));
        self.lignes.clear();
        self.apparitions.clear();
        self.details_ouverts.clear();
    }

    /// Rouvre une conversation gardée.
    fn rouvrir(&mut self, c: Conversation) {
        if self.en_cours() || !self.aller_au_projet(&c.projet) {
            return;
        }
        self.session = Some(Arc::new(Session::new(c.projet.clone())));
        self.lignes = conversations::fil(&c.historique);
        // une conversation rouverte s'affiche d'un coup : seules les nouvelles lignes montent
        self.apparitions = vec![f64::MIN; self.lignes.len()];
        self.conv = Some(c);
        self.details_ouverts.clear();
    }

    fn garder(&mut self) {
        let (Some(c), Some(d)) = (self.conv.as_mut(), self.dossier_conversations.as_deref()) else { return };
        if !c.commencee() {
            return;
        }
        if let Err(e) = c.enregistrer(d) {
            self.statut = format!("✖ Conversation non gardée : {e}");
        }
        self.toutes = conversations::lister(d);
    }

    fn supprimer(&mut self, id: &str) {
        let Some(d) = self.dossier_conversations.clone() else { return };
        if let Some(c) = self.toutes.iter().find(|c| c.id == id) {
            c.supprimer(&d);
        }
        if self.conv.as_ref().is_some_and(|c| c.id == id) && !self.en_cours() {
            if let Some(p) = self.racine() {
                self.demarrer(p);
            }
        }
        self.toutes = conversations::lister(&d);
    }

    fn choisir_un_projet(&mut self) {
        if let Some(d) = rfd::FileDialog::new().set_title("Ouvrir un projet dans KORA Dev").pick_folder() {
            self.demarrer(d);
        }
    }

    // ───────────── l'agent ─────────────

    fn envoyer(&mut self) {
        let demande = self.saisie.trim().to_string();
        let Some(session) = self.session.clone() else { return };
        if demande.is_empty() || self.en_cours() {
            return;
        }
        let Some(conv) = self.conv.as_mut() else { return };
        self.saisie.clear();
        self.lignes.push(Ligne::Personne(demande.clone()));
        if conv.titre.is_empty() {
            conv.titre = conversations::titre_de(&demande);
        }
        session.arret.store(false, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        self.recepteur = Some(rx);
        self.tour = 0;
        let historique = std::mem::take(&mut conv.historique);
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

    fn decider(&mut self, d: Decision) {
        if let Some(a) = self.accord.take() {
            let _ = a.reponse.send(d);
        }
    }

    fn recevoir(&mut self) {
        let Some(rx) = &self.recepteur else { return };
        let mut fini = None;
        let mut a_ouvrir = vec![];
        while let Ok(e) = rx.try_recv() {
            match e {
                Evenement::Reflechit(n) => self.tour = n,
                Evenement::Texte(t) => self.lignes.push(Ligne::Agent(t)),
                Evenement::Appel { id, resume } => self.lignes.push(Ligne::Outil { id, resume, ok: None, sortie: String::new() }),
                Evenement::Resultat { id, ok, texte } => {
                    for l in self.lignes.iter_mut().rev() {
                        if let Ligne::Outil { id: i, ok: etat, sortie, resume } = l {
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
                Evenement::Erreur(t) => self.lignes.push(Ligne::Erreur(t)),
                Evenement::Fini(h) => {
                    fini = Some(h);
                    break;
                }
            }
        }
        if let Some(h) = fini {
            if let Some(c) = self.conv.as_mut() {
                c.historique = h;
            }
            self.recepteur = None;
            self.garder();
        }
        if !a_ouvrir.is_empty() {
            self.dernier_coup_d_oeil = 0.0; // relire tout de suite les onglets déjà ouverts
            let libre = self.actif.and_then(|a| self.onglets.get(a)).is_none_or(|o| o.texte == o.sur_disque);
            for f in a_ouvrir {
                self.ouvrir_relatif(&f, libre);
            }
        }
    }

    // ───────────── la barre latérale ─────────────

    fn barre_laterale(&mut self, ui: &mut egui::Ui) {
        ui.spacing_mut().item_spacing.y = 4.0;
        ui.horizontal(|ui| {
            ui.add_space(6.0);
            self.mascotte_ui(ui, 22.0);
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 0.0;
                ui.label(RichText::new("KORA Dev").family(extra()).size(17.0).color(ENCRE));
                ui.label(RichText::new("Agent de programmation").size(11.5).color(DISCRET));
            });
        });
        ui.add_space(10.0);
        let largeur = ui.available_width();
        let nouvelle = ui.add_enabled(
            !self.en_cours(),
            egui::Button::new(RichText::new("＋  Nouvelle conversation").family(semi()).color(Color32::WHITE))
                .fill(VIOLET)
                .corner_radius(12)
                .min_size(egui::vec2(largeur, 42.0)),
        );
        if nouvelle.on_hover_text("Ctrl+N").clicked() {
            match self.racine() {
                Some(p) => self.demarrer(p),
                None => self.choisir_un_projet(),
            }
        }
        ui.add_space(8.0);
        ui.add(
            egui::TextEdit::singleline(&mut self.recherche)
                .hint_text("🔍  Rechercher une conversation")
                .desired_width(largeur)
                .margin(Margin::symmetric(10, 8)),
        );
        ui.add_space(12.0);
        ui.horizontal(|ui| {
            ui.add_space(8.0);
            ui.label(RichText::new("PROJETS").family(semi()).size(11.0).color(DISCRET));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.add(egui::Button::new(RichText::new("＋").color(DOUX)).frame(false)).on_hover_text("Ouvrir un projet").clicked() {
                    self.choisir_un_projet();
                }
            });
        });

        let bas = 96.0;
        let mut action: Option<Action> = None;
        egui::ScrollArea::vertical().max_height((ui.available_height() - bas).max(60.0)).auto_shrink([false, false]).show(ui, |ui| {
            let filtre = self.recherche.trim().to_lowercase();
            let actuelle = self.conv.as_ref().map(|c| c.id.clone());
            let maintenant = conversations::maintenant();
            for p in self.reglages.projets.clone() {
                let nom = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| p.to_string_lossy().to_string());
                let liste: Vec<&Conversation> =
                    self.toutes.iter().filter(|c| c.projet == p && (filtre.is_empty() || c.titre.to_lowercase().contains(&filtre))).collect();
                if !filtre.is_empty() && liste.is_empty() {
                    continue;
                }
                let r = rangee(ui, 34.0, false, |ui| {
                    ui.label(RichText::new("📁").color(VIOLET));
                    ui.add(egui::Label::new(RichText::new(&nom).family(semi()).color(ENCRE)).truncate());
                });
                let r = r.on_hover_text(p.to_string_lossy());
                if r.clicked() {
                    action = Some(Action::Nouvelle(p.clone()));
                }
                r.context_menu(|ui| {
                    if ui.button("Nouvelle conversation ici").clicked() {
                        action = Some(Action::Nouvelle(p.clone()));
                    }
                    if ui.button("Retirer de la liste").clicked() {
                        action = Some(Action::Retirer(p.clone()));
                    }
                });
                let tout = !filtre.is_empty() || self.projets_ouverts.contains(&p);
                let n = liste.len();
                for c in liste.iter().take(if tout { usize::MAX } else { PAR_PROJET }) {
                    let active = actuelle.as_deref() == Some(c.id.as_str());
                    let tourne = active && self.en_cours();
                    let r = rangee(ui, 32.0, active, |ui| {
                        ui.add_space(22.0);
                        let texte = RichText::new(if c.titre.is_empty() { "Conversation" } else { c.titre.as_str() })
                            .color(if active { ENCRE } else { ENCRE_2 });
                        let texte = if active { texte.family(semi()) } else { texte };
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if tourne {
                                point_qui_bat(ui, VIOLET);
                            } else {
                                ui.label(RichText::new(conversations::age(c.maj, maintenant)).size(11.0).color(DISCRET));
                            }
                            ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                                ui.add(egui::Label::new(texte).truncate());
                            });
                        });
                    });
                    if r.clicked() && !active {
                        action = Some(Action::Rouvrir(c.id.clone()));
                    }
                    r.context_menu(|ui| {
                        if ui.button(RichText::new("Supprimer la conversation").color(ROUGE)).clicked() {
                            action = Some(Action::Supprimer(c.id.clone()));
                        }
                    });
                }
                if n > PAR_PROJET && !tout {
                    ui.horizontal(|ui| {
                        ui.add_space(32.0);
                        if ui.add(egui::Button::new(RichText::new(format!("Voir tout ({n})")).size(12.5).color(VIOLET)).frame(false)).clicked() {
                            action = Some(Action::ToutVoir(p.clone()));
                        }
                    });
                }
                ui.add_space(6.0);
            }
            if self.reglages.projets.is_empty() {
                ui.label(RichText::new("Aucun projet pour l'instant.").color(DISCRET));
            }
        });
        if let Some(a) = action {
            match a {
                Action::Nouvelle(p) => self.demarrer(p),
                Action::Rouvrir(id) => {
                    if let Some(c) = self.toutes.iter().find(|c| c.id == id).cloned() {
                        self.rouvrir(c);
                    }
                }
                Action::Supprimer(id) => self.supprimer(&id),
                Action::Retirer(p) => {
                    self.reglages.projets.retain(|x| *x != p);
                    let _ = self.reglages.enregistrer();
                }
                Action::ToutVoir(p) => {
                    self.projets_ouverts.insert(p);
                }
            }
        }

        // en bas : le modèle et les réglages
        ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
            let largeur = ui.available_width();
            if ui
                .add(egui::Button::new(RichText::new("⚙  Réglages").color(ENCRE)).frame(false).min_size(egui::vec2(largeur, 36.0)))
                .clicked()
            {
                self.ouvrir_reglages();
            }
            egui::Frame::default().fill(FOND).corner_radius(10).inner_margin(Margin::symmetric(10, 8)).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    let (couleur, aide) = match self.joignable {
                        Some(true) => (VERT, "Le serveur du modèle répond"),
                        Some(false) => (ROUGE, "Le serveur du modèle ne répond pas : vérifie qu'il est lancé, ou ouvre les Réglages"),
                        None => (DISCRET, "Vérification…"),
                    };
                    let (r, _) = ui.allocate_exact_size(Vec2::splat(10.0), Sense::hover());
                    ui.painter().circle_filled(r.center(), 4.0, couleur);
                    ui.label(RichText::new(&self.reglages.modele).family(semi()).color(ENCRE));
                    ui.add(egui::Label::new(RichText::new(format!("· {}", ou_tourne(&self.reglages.adresse))).color(DOUX)).truncate())
                        .on_hover_text(aide);
                });
            });
            ui.add_space(2.0);
            ui.separator();
        });
    }

    fn ouvrir_reglages(&mut self) {
        self.brouillon = self.reglages.clone();
        self.message_test.clear();
        self.voir_reglages = true;
    }

    fn mascotte_ui(&self, ui: &mut egui::Ui, largeur: f32) {
        self.mascotte_vivante(ui, largeur, false);
    }

    /// Korachoupi ; « vivant », il respire, se balance et fait ses petits gestes (mouvement::pose_mascotte).
    fn mascotte_vivante(&self, ui: &mut egui::Ui, largeur: f32, vivant: bool) {
        let Some(t) = &self.mascotte else { return };
        let [w, h] = t.resolution();
        let taille = egui::vec2(largeur, largeur * h as f32 / w as f32);
        let image = egui::Image::from_texture(egui::load::SizedTexture::new(t.id(), taille));
        if !vivant || calme(ui.ctx()) {
            ui.add(image);
            return;
        }
        let (rect, _) = ui.allocate_exact_size(taille, Sense::hover());
        let pose = mouvement::pose_mascotte(ui.input(|i| i.time) as f32, taille.y);
        // il pivote autour de ses pieds, comme la mascotte 3D
        image.rotate(pose.angle, egui::vec2(0.5, 1.0)).paint_at(ui, rect.translate(egui::vec2(pose.dx, pose.dy)));
        ui.ctx().request_repaint_after(Duration::from_millis(33));
    }

    // ───────────── la zone de saisie ─────────────

    fn zone_de_saisie(&mut self, ui: &mut egui::Ui, invite: &str) {
        egui::Frame::default()
            .fill(Color32::WHITE)
            .stroke(Stroke::new(1.0, LIGNE))
            .corner_radius(20)
            .inner_margin(Margin { left: 16, right: 12, top: 14, bottom: 12 })
            .shadow(egui::Shadow { offset: [0, 14], blur: 32, spread: 0, color: Color32::from_rgba_unmultiplied(58, 32, 140, 38) })
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                let reponse = ui.add_enabled(
                    !self.en_cours(),
                    egui::TextEdit::multiline(&mut self.saisie)
                        .id_salt("saisie")
                        .hint_text(invite)
                        .frame(egui::Frame::NONE)
                        .margin(Margin::ZERO)
                        .font(egui::FontId::proportional(15.0))
                        .desired_rows(2)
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
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    if ui
                        .add(bouton_contour("＋").min_size(egui::vec2(32.0, 32.0)))
                        .on_hover_text("Joindre un fichier du projet à ta demande")
                        .clicked()
                    {
                        self.joindre_un_fichier();
                    }
                    let projet = self.racine().and_then(|r| r.file_name().map(|n| n.to_string_lossy().to_string())).unwrap_or_default();
                    if puce(ui, "📁", &projet).on_hover_text("Changer de projet").clicked() && !self.en_cours() {
                        self.choisir_un_projet();
                    }
                    if ui.available_width() > 120.0 && puce(ui, "◈", &self.reglages.modele.clone()).on_hover_text("Le modèle : ouvrir les Réglages").clicked() {
                        self.ouvrir_reglages();
                    }
                    if ui.available_width() > 230.0 {
                        puce(ui, "🛡", "Demande l'accord")
                            .on_hover_text("KORA te demande ton accord avant d'écrire un fichier ou de lancer une commande");
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.en_cours() {
                            let b = egui::Button::new(RichText::new("■").size(15.0).color(Color32::WHITE)).fill(ROUGE).corner_radius(12);
                            if ui.add_sized([38.0, 38.0], b).on_hover_text("Arrêter").clicked() {
                                self.arreter();
                            }
                        } else {
                            let pret = !self.saisie.trim().is_empty() && self.session.is_some();
                            let b = egui::Button::new(RichText::new("⬆").size(17.0).color(Color32::WHITE))
                                .fill(if pret { VIOLET } else { Color32::from_rgb(0xBE, 0xAE, 0xF0) })
                                .corner_radius(12);
                            if ui.add_enabled_ui(pret, |ui| ui.add_sized([38.0, 38.0], b)).inner.on_hover_text("Envoyer (Entrée)").clicked() {
                                self.envoyer();
                            }
                        }
                    });
                });
            });
    }

    fn joindre_un_fichier(&mut self) {
        let Some(racine) = self.racine() else { return };
        if let Some(f) = rfd::FileDialog::new().set_directory(&racine).pick_file() {
            if let Ok(r) = f.strip_prefix(&racine) {
                if !self.saisie.is_empty() && !self.saisie.ends_with(' ') {
                    self.saisie.push(' ');
                }
                self.saisie.push_str(&format!("@{} ", r.to_string_lossy().replace('\\', "/")));
            } else {
                self.statut = "✖ Ce fichier n'est pas dans le projet".into();
            }
        }
    }

    // ───────────── le centre ─────────────

    fn sans_projet(&mut self, ui: &mut egui::Ui) {
        ui.vertical_centered(|ui| {
            ui.add_space((ui.available_height() * 0.5 - 200.0).max(20.0));
            self.mascotte_vivante(ui, 70.0, true);
            ui.add_space(18.0);
            ui.label(RichText::new("Bienvenue dans KORA Dev").family(extra()).size(30.0).color(ENCRE));
            ui.add_space(4.0);
            ui.label(RichText::new("Ouvre le dossier d'un projet : KORA lit ton code, propose ses changements et attend ton accord.").size(15.0).color(DOUX));
            ui.add_space(20.0);
            let b = egui::Button::new(RichText::new("📁  Ouvrir un projet").family(semi()).size(15.0).color(Color32::WHITE)).fill(VIOLET).corner_radius(12);
            if ui.add_sized([220.0, 46.0], b).clicked() {
                self.choisir_un_projet();
            }
        });
    }

    fn accueil(&mut self, ui: &mut egui::Ui) {
        let largeur = ui.available_width().min(740.0);
        ui.vertical_centered(|ui| {
            ui.add_space((ui.available_height() * 0.5 - 250.0).max(16.0));
            self.mascotte_vivante(ui, 64.0, true);
            ui.add_space(16.0);
            ui.label(RichText::new("Que construit-on aujourd'hui ?").family(extra()).size(30.0).color(ENCRE));
            ui.add_space(2.0);
            ui.label(RichText::new("KORA lit ton projet, propose ses changements et attend ton accord avant d'agir.").size(15.0).color(DOUX));
            ui.add_space(22.0);
            ui.allocate_ui_with_layout(egui::vec2(largeur, 0.0), Layout::top_down(Align::Min), |ui| {
                self.zone_de_saisie(ui, "Décris une tâche, ou joins un fichier avec ＋");
            });
            ui.add_space(18.0);
            ui.allocate_ui_with_layout(egui::vec2(largeur, 0.0), Layout::left_to_right(Align::Center).with_main_wrap(true), |ui| {
                ui.spacing_mut().item_spacing = egui::vec2(8.0, 8.0);
                for idee in IDEES {
                    let b = egui::Button::new(RichText::new(idee).color(VIOLET_FONCE))
                        .fill(Color32::WHITE)
                        .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(91, 47, 214, 56)))
                        .corner_radius(18)
                        .min_size(egui::vec2(0.0, 36.0));
                    if ui.add(b).clicked() {
                        self.saisie = idee.to_string();
                    }
                }
            });
        });
    }

    fn entete(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            ui.set_min_height(36.0);
            // les boutons d'abord (à droite), le titre prend la place qui reste
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let fichiers = if self.modifies() > 0 { format!("Fichiers ({} ●)", self.modifies()) } else { "Fichiers".to_string() };
                if ui.add(bascule(&fichiers, self.voir_fichiers)).clicked() {
                    self.voir_fichiers = !self.voir_fichiers;
                }
                if ui.add(bascule("Terminal", self.voir_terminal)).clicked() {
                    self.voir_terminal = !self.voir_terminal;
                }
                ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                    let titre =
                        self.conv.as_ref().map(|c| c.titre.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| "Nouvelle conversation".into());
                    ui.add(egui::Label::new(RichText::new(titre).family(semi()).size(15.5).color(ENCRE)).truncate());
                    if ui.available_width() > 120.0 {
                        if let Some(nom) = self.racine().and_then(|r| r.file_name().map(|n| n.to_string_lossy().to_string())) {
                            egui::Frame::default().fill(VIOLET_CLAIR).corner_radius(12).inner_margin(Margin::symmetric(10, 3)).show(ui, |ui| {
                                ui.add(egui::Label::new(RichText::new(format!("📁 {nom}")).size(12.0).color(DOUX)).truncate());
                            });
                        }
                    }
                });
            });
        });
    }

    fn fil(&mut self, ui: &mut egui::Ui) {
        let mut a_ouvrir = None;
        let mut decision = None;
        // chaque nouvelle ligne note l'instant où elle apparaît, pour monter dans le fil
        let maintenant = ui.input(|i| i.time);
        self.apparitions.truncate(self.lignes.len());
        while self.apparitions.len() < self.lignes.len() {
            self.apparitions.push(maintenant);
        }
        if self.accord.is_none() {
            self.accord_depuis = None;
        } else if self.accord_depuis.is_none() {
            self.accord_depuis = Some(maintenant);
        }
        let largeur = ui.available_width().min(760.0);
        egui::ScrollArea::vertical().id_salt("fil").auto_shrink([false, false]).stick_to_bottom(true).show(ui, |ui| {
            ui.add_space(24.0);
            ui.horizontal(|ui| {
                ui.add_space(((ui.available_width() - largeur) / 2.0).max(0.0));
                ui.vertical(|ui| {
                    ui.set_width(largeur);
                    ui.spacing_mut().item_spacing.y = 14.0;
                    let mut i = 0;
                    while i < self.lignes.len() {
                        let e = entree(ui, self.apparitions[i], duree::MONTE, 12.0);
                        match &self.lignes[i] {
                            Ligne::Personne(t) => {
                                animer(ui, e, |ui| ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                                    egui::Frame::default()
                                        .fill(VIOLET)
                                        .corner_radius(CornerRadius { nw: 18, ne: 18, sw: 18, se: 6 })
                                        .inner_margin(Margin::symmetric(16, 12))
                                        .show(ui, |ui| {
                                            ui.set_max_width(largeur * 0.78);
                                            ui.label(RichText::new(t.as_str()).size(14.5).color(Color32::WHITE));
                                        });
                                }));
                                i += 1;
                            }
                            Ligne::Agent(t) => {
                                let t = t.clone();
                                animer(ui, e, |ui| {
                                    ui.horizontal_top(|ui| {
                                        self.mascotte_ui(ui, 16.0);
                                        ui.add_space(6.0);
                                        ui.add(egui::Label::new(RichText::new(t).size(14.5).color(ENCRE)).wrap());
                                    })
                                });
                                i += 1;
                            }
                            Ligne::Erreur(t) => {
                                let t = t.clone();
                                animer(ui, e, |ui| egui::Frame::default().fill(ROUGE_FOND).corner_radius(10).inner_margin(Margin::symmetric(12, 8)).show(ui, |ui| {
                                    ui.set_width(ui.available_width());
                                    ui.label(RichText::new(format!("⚠ {t}")).color(ROUGE));
                                }));
                                i += 1;
                            }
                            Ligne::Outil { .. } => {
                                let debut = i;
                                while i < self.lignes.len() && matches!(self.lignes[i], Ligne::Outil { .. }) {
                                    i += 1;
                                }
                                let (lignes, ouverts) = (&self.lignes[debut..i], &mut self.details_ouverts);
                                if let Some(f) = animer(ui, e, |ui| carte_actions(ui, lignes, ouverts)) {
                                    a_ouvrir = Some(f);
                                }
                            }
                        }
                    }
                    if let Some(a) = &self.accord {
                        // la demande d'accord arrive comme le verdict sur le web : d'un seul mouvement
                        let e = entree(ui, self.accord_depuis.unwrap_or(maintenant), duree::VERDICT, 40.0);
                        decision = animer(ui, e, |ui| carte_accord(ui, a));
                    }
                    if self.en_cours() {
                        ui.horizontal(|ui| {
                            if self.accord.is_some() {
                                point_qui_bat(ui, MEFIANCE);
                                ui.label(RichText::new("KORA attend ton accord pour continuer").color(DOUX));
                            } else {
                                points_qui_tapent(ui, VIOLET);
                                ui.label(RichText::new(format!("KORA réfléchit… (étape {})", self.tour.max(1))).color(DOUX));
                            }
                        });
                    }
                    ui.add_space(12.0);
                });
            });
        });
        if let Some(d) = decision {
            self.decider(d);
        }
        if let Some(f) = a_ouvrir {
            self.ouvrir_relatif(&f, true);
            self.voir_fichiers = true;
        }
    }

    fn rappel_non_enregistres(&mut self, ui: &mut egui::Ui) {
        let n = self.modifies();
        if n > 0 {
            bandeau(ui, |ui| {
                let s = if n > 1 { "s" } else { "" };
                ui.label(RichText::new(format!("{n} fichier{s} non enregistré{s} : KORA voit la version du disque.")).size(12.5).color(ENCRE));
                if ui.small_button("Tout enregistrer").clicked() {
                    self.tout_enregistrer();
                }
            });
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
                ui.label(RichText::new("Choisis un fichier dans la liste, ou « Ouvrir » sous une action de KORA.").color(DOUX));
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
            ui.add_space(6.0);
            ui.checkbox(&mut self.brouillon.calme, "Moins d'animations : la mascotte et l'interface bougent moins");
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
                    calmer(ctx, self.reglages.calme);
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

enum Action {
    Nouvelle(PathBuf),
    Rouvrir(String),
    Supprimer(String),
    Retirer(PathBuf),
    ToutVoir(PathBuf),
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        self.recevoir();
        self.recevoir_terminal();
        if let Some(rx) = &self.verif_joignable {
            if let Ok(ok) = rx.try_recv() {
                self.joignable = Some(ok);
                self.verif_joignable = None;
            }
        }
        if self.en_cours() || self.test_connexion.is_some() || self.terminal.is_some() || self.verif_joignable.is_some() {
            ctx.request_repaint_after(Duration::from_millis(60));
        }
        if self.session.is_some() {
            self.coup_d_oeil(ctx.input(|i| i.time));
            ctx.request_repaint_after(Duration::from_secs(1));
            if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::S)) {
                if let Some(a) = self.actif {
                    self.enregistrer(a);
                }
            }
        }
        if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::N)) {
            if let Some(p) = self.racine() {
                self.demarrer(p);
            }
        }

        let blanc = egui::Frame::default().fill(Color32::WHITE).inner_margin(Margin::symmetric(12, 16)).stroke(Stroke::new(1.0, LIGNE));
        egui::Panel::left("barre").resizable(false).exact_size(276.0).frame(blanc).show(ui, |ui| self.barre_laterale(ui));

        if self.session.is_none() {
            egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND)).show(ui, |ui| self.sans_projet(ui));
        } else {
            // les panneaux glissent depuis leur bord (animation_time = mouvement::duree::GLISSE)
            let mut voir_fichiers = self.voir_fichiers;
            egui::Panel::right("fichiers")
                .resizable(true)
                .drag_to_open(false)
                .default_size(560.0)
                .size_range(380.0..=(ui.available_width() - 420.0).max(380.0))
                .frame(blanc)
                .show_collapsible(ui, &mut voir_fichiers, |ui| {
                    egui::Panel::bottom("statut").frame(egui::Frame::default().inner_margin(Margin { left: 0, right: 0, top: 6, bottom: 0 })).show(ui, |ui| {
                        let couleur = if self.statut.starts_with('✖') { ROUGE } else { DOUX };
                        ui.label(RichText::new(&self.statut).size(12.0).color(couleur));
                    });
                    egui::Panel::left("arbre").resizable(true).default_size(210.0).size_range(140.0..=400.0).frame(egui::Frame::default().inner_margin(Margin { left: 0, right: 8, top: 0, bottom: 0 })).show(ui, |ui| self.explorateur(ui));
                    egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND).corner_radius(12).inner_margin(6.0)).show(ui, |ui| self.editeur(ui));
                });
            self.voir_fichiers = voir_fichiers;
            let mut voir_terminal = self.voir_terminal;
            egui::Panel::bottom("terminal")
                .resizable(true)
                .drag_to_open(false)
                .default_size(220.0)
                .size_range(110.0..=600.0)
                .frame(blanc)
                .show_collapsible(ui, &mut voir_terminal, |ui| self.terminal(ui));
            self.voir_terminal = voir_terminal;
            egui::CentralPanel::default().frame(egui::Frame::default().fill(FOND)).show(ui, |ui| {
                let vide = self.lignes.is_empty() && !self.en_cours();
                let maintenant = ui.input(|i| i.time);
                self.accueil_depuis = if vide { Some(self.accueil_depuis.unwrap_or(maintenant)) } else { None };
                if vide {
                    if self.voir_fichiers || self.voir_terminal || self.modifies() > 0 {
                        egui::Panel::top("entete").frame(egui::Frame::default().inner_margin(Margin::symmetric(20, 10))).show(ui, |ui| self.entete(ui));
                    }
                    egui::CentralPanel::default().frame(egui::Frame::default().inner_margin(Margin::symmetric(32, 0))).show(ui, |ui| {
                        let e = entree(ui, self.accueil_depuis.unwrap_or(maintenant), duree::VERDICT, 16.0);
                        animer(ui, e, |ui| self.accueil(ui));
                    });
                } else {
                    egui::Panel::top("entete")
                        .frame(egui::Frame::default().inner_margin(Margin::symmetric(20, 10)).stroke(Stroke::new(1.0, LIGNE)))
                        .show(ui, |ui| self.entete(ui));
                    egui::Panel::bottom("saisie").frame(egui::Frame::default().inner_margin(Margin { left: 32, right: 32, top: 10, bottom: 22 })).show(ui, |ui| {
                        let largeur = ui.available_width().min(760.0);
                        ui.vertical_centered(|ui| {
                            ui.allocate_ui_with_layout(egui::vec2(largeur, 0.0), Layout::top_down(Align::Min), |ui| {
                                self.rappel_non_enregistres(ui);
                                self.zone_de_saisie(ui, "Réponds à KORA ou demande autre chose…");
                            });
                        });
                    });
                    egui::CentralPanel::default().frame(egui::Frame::default().inner_margin(Margin::symmetric(32, 0))).show(ui, |ui| self.fil(ui));
                }
            });
        }
        self.fenetre_fermeture(&ctx);
        self.fenetre_reglages(&ctx);
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.arreter();
    }
}

/// Une rangée cliquable de la barre latérale, surlignée au survol et quand elle est active.
fn rangee(ui: &mut egui::Ui, hauteur: f32, active: bool, contenu: impl FnOnce(&mut egui::Ui)) -> egui::Response {
    let (rect, r) = ui.allocate_exact_size(egui::vec2(ui.available_width(), hauteur), Sense::click());
    let fond = if active {
        VIOLET_CLAIR
    } else if r.hovered() {
        FOND
    } else {
        Color32::TRANSPARENT
    };
    ui.painter().rect_filled(rect, 10, fond);
    ui.scope_builder(egui::UiBuilder::new().max_rect(rect.shrink2(egui::vec2(10.0, 0.0))).layout(Layout::left_to_right(Align::Center)), contenu);
    r.on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// Un petit point qui pulse (KORA travaille, ou attend).
fn point_qui_bat(ui: &mut egui::Ui, couleur: Color32) {
    let (r, _) = ui.allocate_exact_size(Vec2::splat(14.0), Sense::hover());
    let e = if calme(ui.ctx()) { Allure::REPOS } else { mouvement::pouls(ui.input(|i| i.time) as f32) };
    ui.painter().circle_filled(r.center(), 4.0 * e.echelle, couleur.gamma_multiply(e.opacite));
    if !calme(ui.ctx()) {
        ui.ctx().request_repaint_after(Duration::from_millis(33));
    }
}

/// Les trois points « KORA écrit » (`@keyframes point` sur le web).
fn points_qui_tapent(ui: &mut egui::Ui, couleur: Color32) {
    let (r, _) = ui.allocate_exact_size(egui::vec2(30.0, 14.0), Sense::hover());
    let t = ui.input(|i| i.time) as f32;
    let calme = calme(ui.ctx());
    for k in 0..3 {
        let e = if calme { Allure { opacite: 0.6, ..Allure::REPOS } } else { mouvement::point_qui_tape(t, k) };
        let centre = egui::pos2(r.left() + 5.0 + k as f32 * 10.0, r.center().y + 2.0 + e.dy);
        ui.painter().circle_filled(centre, 4.0, couleur.gamma_multiply(e.opacite));
    }
    if !calme {
        ui.ctx().request_repaint_after(Duration::from_millis(33));
    }
}

/// La petite roue « action en cours » (`@keyframes tourne` : un tour en 0,7 s).
fn roue(ui: &mut egui::Ui, couleur: Color32) {
    let (r, _) = ui.allocate_exact_size(Vec2::splat(16.0), Sense::hover());
    let depart = if calme(ui.ctx()) { 0.0 } else { mouvement::tourne(ui.input(|i| i.time) as f32) };
    let rayon = 6.0;
    let fond = Stroke::new(2.0, couleur.gamma_multiply(0.2));
    ui.painter().circle_stroke(r.center(), rayon, fond);
    // trois quarts de cercle, comme la bordure sans son côté droit sur le web
    let points: Vec<egui::Pos2> = (0..=24)
        .map(|k| {
            let a = depart + k as f32 / 24.0 * std::f32::consts::TAU * 0.75;
            r.center() + rayon * egui::vec2(a.cos(), a.sin())
        })
        .collect();
    ui.painter().add(egui::Shape::line(points, Stroke::new(2.0, couleur)));
    if !calme(ui.ctx()) {
        ui.ctx().request_repaint_after(Duration::from_millis(33));
    }
}

/// « Moins d'animations » : gardé dans la mémoire d'egui pour que tous les dessins le voient.
fn calme(ctx: &egui::Context) -> bool {
    ctx.data(|d| d.get_temp::<bool>(egui::Id::unique("kora-calme"))).unwrap_or(false)
}

fn calmer(ctx: &egui::Context, oui: bool) {
    ctx.data_mut(|d| d.insert_temp(egui::Id::unique("kora-calme"), oui));
    ctx.all_styles_mut(|s| s.animation_time = if oui { 0.0 } else { duree::GLISSE });
}

/// L'état d'un élément apparu au temps `depuis` (secondes d'egui), qui monte sur `distance` px.
fn entree(ui: &egui::Ui, depuis: f64, duree: f32, distance: f32) -> Allure {
    if calme(ui.ctx()) {
        return Allure::REPOS;
    }
    let age = (ui.input(|i| i.time) - depuis).clamp(0.0, 60.0) as f32;
    mouvement::monte(age, duree, distance)
}

/// Dessine `contenu` avec l'opacité et le décalage d'un état ; ne coûte rien au repos.
fn animer<R>(ui: &mut egui::Ui, e: Allure, contenu: impl FnOnce(&mut egui::Ui) -> R) -> R {
    if e == Allure::REPOS {
        return contenu(ui);
    }
    ui.ctx().request_repaint();
    ui.scope(|ui| {
        ui.multiply_opacity(e.opacite);
        ui.with_visual_transform(egui::emath::TSTransform::from_translation(egui::vec2(e.dx, e.dy)), contenu).inner
    })
    .inner
}

fn bouton_contour(t: &str) -> egui::Button<'_> {
    egui::Button::new(RichText::new(t).color(DOUX)).fill(Color32::WHITE).stroke(Stroke::new(1.0, LIGNE)).corner_radius(9)
}

/// Une puce de la zone de saisie : projet, modèle, mode d'accord.
fn puce(ui: &mut egui::Ui, icone: &str, texte: &str) -> egui::Response {
    let mut job = egui::text::LayoutJob::default();
    let police = |c| egui::TextFormat { font_id: egui::FontId::proportional(13.0), color: c, ..Default::default() };
    job.append(icone, 0.0, police(VIOLET));
    job.append(texte, 6.0, police(ENCRE));
    ui.add(egui::Button::new(job).fill(FOND).corner_radius(9).min_size(egui::vec2(0.0, 32.0)))
}

/// Un bouton de l'en-tête qui reste « enfoncé » quand son panneau est ouvert.
fn bascule(texte: &str, actif: bool) -> egui::Button<'static> {
    let (fond, couleur, bord) = if actif { (VIOLET_CLAIR, VIOLET_FONCE, VIOLET) } else { (Color32::WHITE, ENCRE, LIGNE) };
    egui::Button::new(RichText::new(texte.to_string()).size(13.0).color(couleur)).fill(fond).stroke(Stroke::new(1.0, bord)).corner_radius(10).min_size(egui::vec2(0.0, 34.0))
}

/// Les actions de l'agent qui se suivent, dans une carte : « 3 actions », une ligne chacune.
/// Renvoie le fichier à ouvrir si on clique sur « Ouvrir ».
fn carte_actions(ui: &mut egui::Ui, lignes: &[Ligne], ouverts: &mut HashSet<String>) -> Option<String> {
    let mut a_ouvrir = None;
    let n = lignes.len();
    let cle = match &lignes[0] {
        Ligne::Outil { id, .. } => format!("groupe-{id}"),
        _ => String::new(),
    };
    egui::Frame::default().fill(Color32::WHITE).stroke(Stroke::new(1.0, LIGNE)).corner_radius(14).inner_margin(Margin::symmetric(4, 4)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.spacing_mut().item_spacing.y = 0.0;
        let replie = ouverts.contains(&cle);
        let titre = if n > 1 { format!("{n} actions") } else { "1 action".into() };
        let r = rangee(ui, 32.0, false, |ui| {
            ui.label(RichText::new(titre).family(semi()).size(12.5).color(DOUX));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(RichText::new(if replie { "⏷" } else { "⏶" }).color(DISCRET));
            });
        });
        if r.clicked() {
            if replie {
                ouverts.remove(&cle);
            } else {
                ouverts.insert(cle.clone());
            }
        }
        if replie {
            return;
        }
        for l in lignes {
            let Ligne::Outil { id, resume, ok, sortie } = l else { continue };
            let (verbe, objet) = conversations::decouper(resume, ok.is_some());
            let fichier = projet::fichier_du_resume(resume).map(str::to_string);
            let detail = ouverts.contains(id);
            let r = rangee(ui, 34.0, false, |ui| {
                match ok {
                    None => {
                        roue(ui, VIOLET);
                    }
                    Some(true) => {
                        ui.label(RichText::new("✔").color(VERT));
                    }
                    Some(false) => {
                        ui.label(RichText::new("✖").color(ROUGE));
                    }
                }
                ui.label(RichText::new(verbe).family(semi()).size(13.0).color(ENCRE));
                ui.add(egui::Label::new(RichText::new(objet).monospace().size(12.5).color(ENCRE_2)).truncate());
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if let Some(f) = &fichier {
                        if ui.add(egui::Button::new(RichText::new("Ouvrir").size(12.0).color(VIOLET)).frame(false)).clicked() {
                            a_ouvrir = Some(f.clone());
                        }
                    }
                });
            });
            if r.clicked() {
                if detail {
                    ouverts.remove(id);
                } else {
                    ouverts.insert(id.clone());
                }
            }
            if detail && !sortie.is_empty() {
                egui::Frame::default().fill(FOND).corner_radius(8).inner_margin(8.0).outer_margin(Margin::symmetric(8, 4)).show(ui, |ui| {
                    egui::ScrollArea::vertical().max_height(240.0).id_salt(format!("s{id}")).show(ui, |ui| {
                        let mut t = sortie.as_str();
                        ui.add(egui::TextEdit::multiline(&mut t).code_editor().frame(egui::Frame::NONE).desired_width(f32::INFINITY));
                    });
                });
            }
        }
    });
    a_ouvrir
}

/// La demande d'accord, dans le fil : le changement en rouge et vert, et les trois réponses.
fn carte_accord(ui: &mut egui::Ui, a: &Accord) -> Option<Decision> {
    let mut decision = None;
    let ajouts = a.details.lines().filter(|l| l.starts_with("+ ")).count();
    let retraits = a.details.lines().filter(|l| l.starts_with("- ")).count();
    egui::Frame::default()
        .fill(Color32::WHITE)
        .stroke(Stroke::new(1.5, VIOLET))
        .corner_radius(14)
        .shadow(egui::Shadow { offset: [0, 12], blur: 28, spread: 0, color: Color32::from_rgba_unmultiplied(58, 32, 140, 45) })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = 0.0;
            egui::Frame::default().inner_margin(Margin::symmetric(14, 12)).show(ui, |ui| {
                ui.horizontal(|ui| {
                    let (verbe, objet) = conversations::decouper(&a.resume, false);
                    ui.label(RichText::new(verbe).family(semi()).size(14.0).color(ENCRE));
                    ui.add(egui::Label::new(RichText::new(objet).monospace().size(12.5).color(ENCRE_2)).truncate());
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if retraits > 0 {
                            ui.label(RichText::new(format!("−{retraits}")).monospace().color(ROUGE));
                        }
                        if ajouts > 0 {
                            ui.label(RichText::new(format!("+{ajouts}")).monospace().color(VERT));
                        }
                    });
                });
            });
            if !a.details.is_empty() {
                ui.separator();
                // le titre de la carte nomme déjà le fichier ou le dossier : on ne garde que le changement
                let lignes: Vec<&str> = a
                    .details
                    .lines()
                    .filter(|l| !l.starts_with("Fichier : ") && !l.starts_with("Dossier : "))
                    .skip_while(|l| l.trim().is_empty())
                    .collect();
                egui::ScrollArea::vertical().max_height(300.0).min_scrolled_height(300.0).id_salt("accord").show(ui, |ui| {
                    ui.add_space(6.0);
                    for l in lignes {
                        let (fond, couleur) = if l.starts_with("+ ") {
                            (VERT_FOND, Color32::from_rgb(0x08, 0x5C, 0x32))
                        } else if l.starts_with("- ") {
                            (ROUGE_FOND, Color32::from_rgb(0xA3, 0x24, 0x1A))
                        } else {
                            (Color32::TRANSPARENT, DISCRET)
                        };
                        egui::Frame::default().fill(fond).inner_margin(Margin::symmetric(14, 1)).show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.label(RichText::new(l).monospace().size(12.5).color(couleur));
                        });
                    }
                    ui.add_space(6.0);
                });
                ui.separator();
            }
            egui::Frame::default().inner_margin(Margin::symmetric(14, 12)).show(ui, |ui| {
                ui.horizontal(|ui| {
                    let oui = egui::Button::new(RichText::new("Autoriser").family(semi()).color(Color32::WHITE)).fill(VIOLET).corner_radius(10);
                    if ui.add_sized([110.0, 36.0], oui).clicked() {
                        decision = Some(Decision::Oui);
                    }
                    let toujours = egui::Button::new(RichText::new("Toujours pour cette session").color(VIOLET_FONCE))
                        .fill(Color32::WHITE)
                        .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(91, 47, 214, 76)))
                        .corner_radius(10)
                        .min_size(egui::vec2(0.0, 36.0));
                    if ui.add(toujours).clicked() {
                        decision = Some(Decision::Toujours);
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if ui.add(egui::Button::new(RichText::new("Refuser").color(ROUGE)).frame(false).min_size(egui::vec2(0.0, 36.0))).clicked() {
                            decision = Some(Decision::Non);
                        }
                    });
                });
            });
        });
    decision
}

/// « sur cet ordinateur » pour un serveur local, sinon le nom de la machine.
fn ou_tourne(adresse: &str) -> String {
    let hote = adresse.split("://").nth(1).unwrap_or(adresse).split(['/', ':']).next().unwrap_or("");
    if hote.is_empty() || hote == "localhost" || hote.starts_with("127.") {
        "sur cet ordinateur".into()
    } else {
        hote.to_string()
    }
}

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
    // les polices de KORA : Plus Jakarta Sans (texte), JetBrains Mono (code) ; celles d'egui restent en secours (symboles)
    let mut polices = egui::FontDefinitions::default();
    let mut ajouter = |nom: &str, octets: &'static [u8]| {
        polices.font_data.insert(nom.into(), Arc::new(egui::FontData::from_static(octets)));
    };
    ajouter("jakarta", include_bytes!("../assets/polices/PlusJakartaSans-Regular.ttf"));
    ajouter("jakarta-semi", include_bytes!("../assets/polices/PlusJakartaSans-SemiBold.ttf"));
    ajouter("jakarta-extra", include_bytes!("../assets/polices/PlusJakartaSans-ExtraBold.ttf"));
    ajouter("jetbrains", include_bytes!("../assets/polices/JetBrainsMono-Regular.ttf"));
    let secours = polices.families.get(&FontFamily::Proportional).cloned().unwrap_or_default();
    polices.families.entry(FontFamily::Proportional).or_default().insert(0, "jakarta".into());
    polices.families.entry(FontFamily::Monospace).or_default().insert(0, "jetbrains".into());
    for (famille, police) in [(semi(), "jakarta-semi"), (extra(), "jakarta-extra")] {
        let mut v = vec![police.to_string()];
        v.extend(secours.iter().cloned());
        polices.families.insert(famille, v);
    }
    ctx.set_fonts(polices);

    ctx.set_theme(egui::Theme::Light);
    ctx.all_styles_mut(|s| {
        use egui::TextStyle::*;
        s.text_styles = [
            (Small, egui::FontId::proportional(12.0)),
            (Body, egui::FontId::proportional(14.0)),
            (Button, egui::FontId::proportional(14.0)),
            (Heading, egui::FontId::new(20.0, extra())),
            (Monospace, egui::FontId::monospace(13.0)),
        ]
        .into();
        let v = &mut s.visuals;
        v.panel_fill = FOND;
        v.window_fill = Color32::WHITE;
        v.window_stroke = Stroke::new(1.0, LIGNE);
        v.window_corner_radius = CornerRadius::same(16);
        v.extreme_bg_color = Color32::WHITE;
        v.faint_bg_color = FOND;
        v.hyperlink_color = VIOLET;
        v.selection.bg_fill = Color32::from_rgb(0xDD, 0xD3, 0xFF);
        v.selection.stroke = Stroke::new(1.0, VIOLET);
        v.override_text_color = None;
        for w in [&mut v.widgets.noninteractive, &mut v.widgets.inactive, &mut v.widgets.hovered, &mut v.widgets.active, &mut v.widgets.open] {
            w.corner_radius = CornerRadius::same(10);
        }
        v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, LIGNE);
        v.widgets.inactive.weak_bg_fill = FOND;
        v.widgets.inactive.bg_fill = FOND;
        v.widgets.inactive.fg_stroke = Stroke::new(1.0, ENCRE);
        v.widgets.inactive.bg_stroke = Stroke::new(1.0, LIGNE);
        v.widgets.hovered.weak_bg_fill = VIOLET_CLAIR;
        v.widgets.hovered.bg_fill = VIOLET_CLAIR;
        v.widgets.hovered.bg_stroke = Stroke::new(1.0, Color32::from_rgba_unmultiplied(91, 47, 214, 90));
        v.widgets.hovered.fg_stroke = Stroke::new(1.5, ENCRE);
        v.widgets.active.weak_bg_fill = Color32::from_rgb(0xDD, 0xD3, 0xFF);
        v.widgets.active.fg_stroke = Stroke::new(1.5, ENCRE);
        s.spacing.item_spacing = egui::vec2(8.0, 6.0);
        s.spacing.button_padding = egui::vec2(12.0, 6.0);
        s.spacing.text_edit_width = 300.0;
        s.interaction.selectable_labels = false;
    });
}

fn icone() -> Option<egui::IconData> {
    let img = image::load_from_memory(include_bytes!("../assets/icone.png")).ok()?.to_rgba8();
    let (width, height) = img.dimensions();
    Some(egui::IconData { rgba: img.into_raw(), width, height })
}

fn options(renderer: eframe::Renderer) -> eframe::NativeOptions {
    let mut viewport = egui::ViewportBuilder::default().with_title("KORA Dev").with_inner_size([1360.0, 860.0]).with_min_inner_size([900.0, 600.0]);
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
