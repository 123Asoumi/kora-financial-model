//! Le système d'animation de KORA, repris de l'appli web (web/index.html, web/mascotte/korachoupi.html) :
//! les mêmes courbes, les mêmes durées et les mêmes mouvements, pour que KORA Dev bouge comme KORA.
//! Tout est calculé à partir d'un temps en secondes : rien ici ne dépend d'egui, ce qui permet de le tester.

/// Durées de KORA, en secondes.
pub mod duree {
    /// survol, appui sur un bouton
    pub const RAPIDE: f32 = 0.15;
    /// bascules, menus, fondus courts
    pub const COURT: f32 = 0.2;
    /// fondu d'un élément qui apparaît ou disparaît
    pub const FONDU: f32 = 0.25;
    /// un panneau qui glisse depuis le côté
    pub const GLISSE: f32 = 0.3;
    /// un message qui monte dans le fil
    pub const MONTE: f32 = 0.35;
    /// une carte importante (le verdict sur le web, la demande d'accord ici)
    pub const VERDICT: f32 = 0.45;
    /// la mascotte qui change de place
    pub const LENT: f32 = 0.7;
}

/// Une courbe de Bézier cubique, comme `cubic-bezier(x1, y1, x2, y2)` en CSS.
#[derive(Debug, Clone, Copy)]
pub struct Courbe(pub f32, pub f32, pub f32, pub f32);

/// La courbe signature de KORA : départ vif, arrivée tout en douceur.
pub const RESSORT: Courbe = Courbe(0.2, 0.8, 0.2, 1.0);
/// `ease` en CSS
pub const DOUX: Courbe = Courbe(0.25, 0.1, 0.25, 1.0);
/// `ease-in-out` en CSS
pub const VA_ET_VIENT: Courbe = Courbe(0.42, 0.0, 0.58, 1.0);
/// `ease-out` en CSS
pub const SORTIE: Courbe = Courbe(0.0, 0.0, 0.58, 1.0);

impl Courbe {
    /// La valeur de la courbe pour un avancement x entre 0 et 1.
    pub fn en(self, x: f32) -> f32 {
        let x = x.clamp(0.0, 1.0);
        if x == 0.0 || x == 1.0 {
            return x;
        }
        let Courbe(x1, y1, x2, y2) = self;
        let bez = |a: f32, b: f32, t: f32| {
            let u = 1.0 - t;
            3.0 * u * u * t * a + 3.0 * u * t * t * b + t * t * t
        };
        // on cherche t tel que bez_x(t) = x (par dichotomie : sûr et assez rapide pour 60 images/s)
        let (mut bas, mut haut) = (0.0f32, 1.0f32);
        let mut t = x;
        for _ in 0..24 {
            let v = bez(x1, x2, t);
            if (v - x).abs() < 1e-5 {
                break;
            }
            if v < x {
                bas = t;
            } else {
                haut = t;
            }
            t = 0.5 * (bas + haut);
        }
        bez(y1, y2, t)
    }
}

/// L'avancement (0 → 1) d'une animation commencée il y a `age` secondes et qui dure `duree` secondes.
pub fn avancement(age: f32, duree: f32) -> f32 {
    if duree <= 0.0 {
        1.0
    } else {
        (age / duree).clamp(0.0, 1.0)
    }
}

/// Un état visuel : opacité, et décalage en pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Etat {
    pub opacite: f32,
    pub dx: f32,
    pub dy: f32,
    pub echelle: f32,
}

impl Etat {
    pub const REPOS: Etat = Etat { opacite: 1.0, dx: 0.0, dy: 0.0, echelle: 1.0 };
}

/// `@keyframes monte` : l'élément arrive d'un peu plus bas en apparaissant.
/// Sur le web : 40 px pour les feuilles, ici 12 px pour les messages (le fil est plus serré).
pub fn monte(age: f32, duree: f32, distance: f32) -> Etat {
    let p = RESSORT.en(avancement(age, duree));
    Etat { opacite: p, dy: distance * (1.0 - p), ..Etat::REPOS }
}

/// `@keyframes glisse` : l'élément arrive du côté droit.
pub fn glisse(age: f32, duree: f32, distance: f32) -> Etat {
    let p = RESSORT.en(avancement(age, duree));
    Etat { opacite: p, dx: distance * (1.0 - p), ..Etat::REPOS }
}

/// `@keyframes fondu`
pub fn fondu(age: f32, duree: f32) -> Etat {
    Etat { opacite: DOUX.en(avancement(age, duree)), ..Etat::REPOS }
}

/// `@keyframes point` : les trois points « KORA écrit », 1,2 s, décalés de 0,15 s.
/// 0 %, 60 %, 100 % : opacité 0,3 au repos ; 30 % : opacité 1, 4 px plus haut.
pub fn point_qui_tape(t: f32, rang: usize) -> Etat {
    let cycle = 1.2;
    let p = ((t - rang as f32 * 0.15).rem_euclid(cycle)) / cycle;
    let k = if p < 0.3 {
        VA_ET_VIENT.en(p / 0.3)
    } else if p < 0.6 {
        1.0 - VA_ET_VIENT.en((p - 0.3) / 0.3)
    } else {
        0.0
    };
    Etat { opacite: 0.3 + 0.7 * k, dy: -4.0 * k, ..Etat::REPOS }
}

/// `@keyframes pouls` : le point d'état qui bat, 1 s ; à mi-chemin il grossit à 1,6 et pâlit à 0,45.
pub fn pouls(t: f32) -> Etat {
    let p = t.rem_euclid(1.0);
    let k = if p < 0.5 { VA_ET_VIENT.en(p / 0.5) } else { 1.0 - VA_ET_VIENT.en((p - 0.5) / 0.5) };
    Etat { opacite: 1.0 - 0.55 * k, echelle: 1.0 + 0.6 * k, ..Etat::REPOS }
}

/// `@keyframes tourne` : la roue « action en cours », un tour en 0,7 s ; renvoie un angle en radians.
pub fn tourne(t: f32) -> f32 {
    (t.rem_euclid(0.7) / 0.7) * std::f32::consts::TAU
}

/// Les petits gestes de Korachoupi quand il attend (web/mascotte/korachoupi.html) :
/// il respire et se balance doucement, et toutes les quelques secondes il regarde de côté,
/// penche la tête ou fait un petit saut.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Geste {
    Rien,
    Regarde,
    Penche,
    Saute,
}

impl Geste {
    pub fn duree(self) -> f32 {
        match self {
            Geste::Rien => 0.0,
            Geste::Regarde => 2.4,
            Geste::Penche => 2.2,
            Geste::Saute => 1.1,
        }
    }
}

/// La pose de la mascotte : décalage en pixels (pour une mascotte de `taille` px de haut) et angle en radians.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub dx: f32,
    pub dy: f32,
    pub angle: f32,
}

/// Un créneau de 6 s contient au plus un geste ; le choix dépend du numéro du créneau (pas de hasard : c'est reproductible).
const CRENEAU: f32 = 6.0;

fn melange(n: u64) -> u64 {
    let mut x = n.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

/// Le geste en cours au temps t : (geste, avancement 0 → 1, côté -1 ou 1).
pub fn geste(t: f32) -> (Geste, f32, f32) {
    if t < 0.0 {
        return (Geste::Rien, 0.0, 1.0);
    }
    let n = (t / CRENEAU).floor() as u64;
    let h = melange(n);
    let g = match h % 4 {
        0 => Geste::Rien,
        1 => Geste::Regarde,
        2 => Geste::Penche,
        _ => Geste::Saute,
    };
    if g == Geste::Rien {
        return (g, 0.0, 1.0);
    }
    // le geste commence entre 1 s et (6 - durée) s après le début du créneau
    let marge = (CRENEAU - 1.0 - g.duree()).max(0.0);
    let debut = 1.0 + marge * ((h >> 8) % 1000) as f32 / 1000.0;
    let cote = if (h >> 20).is_multiple_of(2) { -1.0 } else { 1.0 };
    let dans = t - n as f32 * CRENEAU - debut;
    if dans < 0.0 || dans > g.duree() {
        (Geste::Rien, 0.0, cote)
    } else {
        (g, dans / g.duree(), cote)
    }
}

/// La pose de Korachoupi au temps t, pour une image de `taille` px de haut.
pub fn pose_mascotte(t: f32, taille: f32) -> Pose {
    let u = taille / 100.0;
    // respiration et balancement (les mêmes fréquences que la mascotte 3D)
    let mut dy = (t * 0.8).sin() * 1.6 * u;
    let mut dx = (t * 0.53).sin() * 0.6 * u;
    let mut angle = (t * 0.53).sin() * 0.03;
    let (g, p, cote) = geste(t);
    // enveloppe : le geste monte puis redescend en douceur
    let env = (std::f32::consts::PI * p).sin();
    match g {
        Geste::Rien => {}
        Geste::Regarde => {
            dx += cote * 3.0 * u * env;
            angle += cote * 0.06 * env;
        }
        Geste::Penche => angle += cote * 0.1 * env,
        Geste::Saute => {
            dy -= 9.0 * u * (std::f32::consts::PI * p).sin();
            angle += cote * 0.04 * (std::f32::consts::TAU * p).sin();
        }
    }
    Pose { dx, dy, angle }
}
