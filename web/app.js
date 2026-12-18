import { BULLES_VERDICT, creerBulles } from "./bulles.js"
import { SPACE_FON, MODELE_EN_LIGNE, CERVEAU_FORT_EN_LIGNE, MODELES_EXTERNES_EN_LIGNE, GT5_PAIEMENT_DEMO, SUPABASE_URL, SUPABASE_CLE_PUBLIQUE } from "./config.js"
import { PASS, FAMILLES, CATEGORIES, MODELES_PASS, DEBIT_REDUIT, CODE_DEMO, DELAI_PAIEMENT, creerReserveLocale, creerReserveSupabase, normaliserTelephone, afficherTelephone, contenu, duree, francs, coutDemande } from "./forfaits.js"
import { stockageCerveau, chargerCerveau, consulterCerveau, installerCerveau, retirerCerveau, probasRenforcees } from "./cerveau-fort.js"
import { chargerModele, verifierMiseAJour, stockageNavigateur } from "./maj-modele.js"
import { estAppli, estAndroid, estBureau, etatBulle, demarrerBulle, arreterBulle, ecouterAppli, chercherMiseAJour, etatMiseAJour, telechargerMiseAJour, installerMiseAJour, surInstallation, nettoyerMisesAJour, etatAppel } from "./natif.js"
import { creerVoix } from "./voix.js"
import { chercherFiche } from "./reponses.js"
import {
    STATUTS, PH, ETAPES_URGENCE, PUCES_EXPEDITEUR, PUCES_PREMIER, PUCES_REPONDRE, PUCES_SUITE, toutesLesPhrases,
} from "./phrases.js"

const $ = (id) => document.getElementById(id)
const app = $("app")
const fil = $("fil")
const saisie = $("saisie")
const mascotte = $("mascotte")

let kora = null
let fonHumain = {} // traductions humaines : phrase française → phrase en fon (fon.json)
let langue = "fr"
let attente = null // question en cours : { type: "expediteur" | "nom" | "repondre" | "premier" }
let dernier = null // dernier message analysé : { texte, original, ctx, r, niveau1 }
// le solde des forfaits IA (web/forfaits.js), lu au démarrage puis après chaque achat ou décompte
// la réserve des pass : la maquette dans le téléphone, remplacée par Supabase quand il est configuré
let reserveGT5 = creerReserveLocale()
let soldeGT5 = { passes: [], parModele: {}, aDejaEuUnPass: false, debitRestant: 0 }
let historique = [] // la discussion libre avec l'assistant, en français : [{ role, content }]

const BULLES = BULLES_VERDICT
const COULEURS = { arnaque: "var(--alerte)", suspect: "var(--mefiance)", sur: "var(--sur)" }
// Lecture du texte des captures : Tesseract embarqué dans l'appli (vendor/tesseract), marche sans internet
const TESSERACT = "./vendor/tesseract/tesseract.esm.min.js"
const DOSSIER_TESSERACT = new URL("vendor/tesseract/", location.href).href
const GRADIO = "https://cdn.jsdelivr.net/npm/@gradio/client@2.8.0/+esm"

const EXEMPLES = [
    ["Un « agent MTN » me demande un code", "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp"],
    ["On m'a envoyé de l'argent « par erreur »", "Bsr, j'ai envoyé 20000 sur ton numéro par erreur c'était pour ma mère malade, renvoie moi stp 🙏"],
    ["Un prêt rapide sans garantie", "Prêt rapide sans garantie : recevez 300 000 F en 10 minutes sur votre MoMo. Payez d'abord 7 500 F de frais de dossier au 01 66 00 00 00."],
    ["J'ai gagné au tirage Moov ?", "Félicitations ! Votre numéro a gagné 500 000 FCFA au tirage Moov. Pour retirer, envoyez 5 000 FCFA de frais au 01 97 12 34 56."],
    ["Mon compte serait bloqué", "Moov Money : votre compte a été bloqué pour activité suspecte. Cliquez sur moov-securite.top pour le réactiver."],
    ["Un SMS de dépôt : vrai ou faux ?", "Vous avez reçu 25 000 FCFA de DOSSOU Koffi (01 97 00 00 00). Nouveau solde : 31 500 FCFA. ID transaction : 7A3F9C21B0."],
    ["Un travail payé en ligne", "Salut, j'ai un petit job pour toi : tu likes des vidéos TikTok et tu gagnes 15 000 FCFA par jour. Il faut juste activer ton compte avec 5 000 F."],
    ["Mon argent doublé en 7 jours", "Investis 50 000 F aujourd'hui et reçois le double dans 7 jours. Placement 100 % garanti, déjà 3 000 membres au Bénin !"],
    ["Un proche avec un nouveau numéro", "Salut c'est moi Codjo, j'ai changé de numéro. Enregistre celui-ci. Tu peux m'envoyer 20 000 F ? Je te rembourse demain."],
    ["Un colis bloqué en douane", "DHL : votre colis 8F3A21C0D9 est bloqué en douane. Payez 7 500 FCFA de frais de dédouanement sur dhl-suivi-bj.xyz"],
    ["On menace de publier mes photos", "J'ai enregistré notre appel vidéo. Si tu n'envoies pas 50 000 F au 01 66 12 34 56 avant ce soir, j'envoie la vidéo à tous tes contacts WhatsApp."],
]

const echapper = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const calme = () => document.body.classList.contains("calme") || matchMedia("(prefers-reduced-motion: reduce)").matches
const pause = (ms) => new Promise((ok) => setTimeout(ok, calme() ? 0 : ms))
const tactile = () => matchMedia("(pointer: coarse)").matches
const modeFon = () => langue === "fon"
function el(tag, classe) { const e = document.createElement(tag); if (classe) e.className = classe; return e }
function memoire(cle, valeur) {
    try { if (valeur === undefined) return localStorage.getItem(cle); localStorage.setItem(cle, valeur) } catch (_) { return null }
}

/* ================= mascotte (en bas à gauche de chaque écran) ================= */
let mascottePrete = false
let regardActuel = null
let messageEnAttente = null
const bulles = creerBulles($("perso-bulle"))  // bulles de texte : voir bulles.js (désactivées pour l'instant)
// Korachoupi peut avoir fini de charger AVANT ce script (il se charge vite depuis la 1.0.7) : on vérifie
// tout de suite, puis à l'évènement « load », puis à son message « pret » (premier rendu 3D).
function mascotteChargee() {
    if (mascottePrete) return
    mascottePrete = true
    if (messageEnAttente) { const m = messageEnAttente; messageEnAttente = null; envoyerMascotte(m) }
    majRegard()
}
// sur l'accueil, Korachoupi est en haut et regarde la barre de saisie ; en discussion, il regarde devant lui
function majRegard() {
    const r = $("app").classList.contains("vide") ? 0.32 : 0
    if (r === regardActuel || !mascottePrete) return
    regardActuel = r
    try { mascotte.contentWindow.postMessage({ kora: { regarde: r } }, "*") } catch (_) {}
}
new MutationObserver(majRegard).observe($("app"), { attributes: true, attributeFilter: ["class"] })
mascotte.addEventListener("load", mascotteChargee)
try { if (mascotte.contentDocument?.readyState === "complete" && mascotte.contentWindow.location.href !== "about:blank") mascotteChargee() } catch (_) {}
function mascotteRendue() { mascotte.classList.add("pret"); mascotteChargee() } // l'image d'attente s'efface
addEventListener("message", (e) => {
    if (e.source === mascotte.contentWindow && e.data?.korachoupi === "pret") mascotteRendue()
})
// Le message « pret » peut partir avant que ce script l'écoute : on regarde aussi directement si la 3D
// est affichée (même origine), et au bout de 15 s on retire l'image d'attente quoi qu'il arrive.
{
    const debutAttente = Date.now()
    const verifierRendu = setInterval(() => {
        let rendu = false
        try { rendu = !!mascotte.contentWindow?.__rendu } catch (_) {}
        if (rendu || Date.now() - debutAttente > 15000) { clearInterval(verifierRendu); mascotteRendue() }
    }, 250)
}
function envoyerMascotte(message) {
    if (!mascottePrete) { messageEnAttente = message; return }
    try { mascotte.contentWindow.postMessage({ kora: message }, "*") } catch (_) {}
}
function piloter({ emotion, bulle: texte, gratter } = {}) {
    // l'émotion va à la mascotte 3D ; le texte va aux bulles (bulles.js), éteintes pour l'instant
    envoyerMascotte({ emotion, gratter, bulle: "" })
    bulles.dire(texte, { enDiscussion: document.body.classList.contains("s-chat") })
}
function ecran(nom) {
    document.body.classList.remove("s-splash", "s-onb", "s-chat")
    document.body.classList.add(nom)
    if (nom !== "s-chat") fermerMenu()
}

/* ================= le menu de la mascotte (la toucher l'ouvre) ================= */
$("poignee").addEventListener("click", () => basculerMenu())
function basculerMenu() {
    const ouvert = document.body.classList.toggle("menu-ouvert")
    $("poignee").setAttribute("aria-expanded", String(ouvert))
    document.querySelector(".nav-bas .fab")?.setAttribute("aria-expanded", String(ouvert))
    $("joindre").setAttribute("aria-expanded", String(ouvert))
    if (ouvert) { bulles.cacher(); envoyerMascotte({ emotion: "surpris" }); $("menu-bulle").querySelector("button:not([hidden])")?.focus() }
}
function fermerMenu() {
    document.body.classList.remove("menu-ouvert")
    $("poignee")?.setAttribute("aria-expanded", "false")
    document.querySelector(".nav-bas .fab")?.setAttribute("aria-expanded", "false")
    $("joindre")?.setAttribute("aria-expanded", "false")
}
document.addEventListener("pointerdown", (e) => {
    if (document.body.classList.contains("menu-ouvert") && !e.target.closest("#menu-bulle, #poignee, .nav-bas .fab, #joindre")) fermerMenu()
})
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fermerMenu() })
if (navigator.mediaDevices?.getDisplayMedia && !matchMedia("(pointer: coarse)").matches && !estAppli)
    $("menu-bulle").querySelector('[data-m="ecran"]').hidden = false
if (estAppli) {
    $("menu-bulle").querySelector('[data-m="flottante"]').hidden = false
    $("r-bulle-bloc").hidden = false
    $("r-maj-bloc").hidden = !estAndroid // la mise à jour intégrée n'existe que sur Android
    $("telecharger").hidden = true
}
$("menu-bulle").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-m]")
    if (!b) return
    fermerMenu()
    const action = b.dataset.m
    if (action === "capture") $("fichier").click()
    else if (action === "ecran") partagerEcran()
    else if (action === "ecrire") saisie.focus()
    else if (action === "astuce") expliquerPartage()
    else if (action === "flottante") activerBulle()
    else if (action === "appel") suivreAppel()
})
piloter({ emotion: "joyeux", bulle: "Je me prépare…" })

/* ================= chargement ================= */
const debut = performance.now()
let progres = 0
const barre = $("barre")
const minuteur = setInterval(() => { progres += (92 - progres) * 0.09; barre.style.width = `${progres}%` }, 90)

// Le modèle : celui téléchargé par la dernière mise à jour s'il est sain, sinon le précédent,
// sinon celui livré avec l'appli (maj-modele.js). Puis, en tâche de fond, au plus une fois par semaine
// et en Wi-Fi : un modèle plus récent, vérifié par son empreinte SHA-256, pour le démarrage suivant.
let stockageModele = null
try { if (globalThis.caches && globalThis.isSecureContext) stockageModele = stockageNavigateur() } catch (_) {}
const pret = chargerModele({ stockage: stockageModele, journal: (t) => console.warn("KORA :", t) })
    .then(({ kora: k, modele, origine }) => {
        kora = k
        const info = $("modele-info")
        if (info) info.textContent = `Modèle d'analyse ${modele.version} du ${modele.date}, ${origine === "appli" ? "livré avec l'appli" : "mis à jour par internet"}.`
        // le cerveau renforcé (s'il a été téléchargé) démarre après l'accueil, sans le ralentir
        if (stockageModele) setTimeout(chargerLeCerveau, 2500)
        if (stockageModele) setTimeout(() => verifierMiseAJour({ adresse: MODELE_EN_LIGNE, versionUtilisee: modele.version,
            categories: modele.categories, stockage: stockageModele }).then((e) => console.info("KORA : mise à jour du modèle :", e)), 8000)
        return kora
    })
    .catch((e) => { console.error("KORA : modèle", e); return null })
fetch("fon.json").then((r) => r.json()).then((j) => {
    for (const [fr, fon] of Object.entries(j.phrases || {})) if (fon && fon.trim()) fonHumain[fr] = fon.trim()
}).catch(() => {})

pret.then(async () => {
    clearInterval(minuteur)
    if (!kora) {
        barre.style.width = "100%"
        $("splash-etat").innerHTML = `Le modèle KORA n'a pas pu être chargé. Vérifie ta connexion.<br><button class="principal" type="button" onclick="location.reload()">Réessayer</button>`
        return
    }
    barre.style.width = "100%"
    $("splash-etat").textContent = "Prêt."
    await new Promise((ok) => setTimeout(ok, Math.max(250, 1500 - (performance.now() - debut))))
    $("splash").classList.add("fini")
    const partage = new URLSearchParams(location.search).has("partage")
    if (memoire("kora-onb") || partage) { entrerDiscussion(); if (partage) recevoirPartage() }
    else { ecran("s-onb"); montrerEtape(0) }
    ecouterAppli({
        surImage: (fichier, etiquette) => { if (!document.body.classList.contains("s-chat")) entrerDiscussion(); lireImage(fichier, etiquette) },
        surTexte: (texte) => { if (!document.body.classList.contains("s-chat")) entrerDiscussion(); analyserMessage(texte) },
        surAppel: () => suivreAppel(),
    })
})

/* ================= onboarding ================= */
const EMOTIONS_ONB = [["surpris", "Une arnaque ?"], ["joyeux", "Écris comme tu veux !"], ["amoureux", "Ton message reste chez toi."]]
const etapesOnb = [...document.querySelectorAll(".onb-etape")]
let etapeOnb = 0
let etatAvantOnb = null

function montrerEtape(i) {
    etapeOnb = i
    $("onb-piste").style.transform = `translateX(${-i * 100}%)`
    etapesOnb.forEach((e, k) => e.toggleAttribute("inert", k !== i))
    document.querySelectorAll("#points i").forEach((p, k) => p.classList.toggle("on", k === i))
    $("onb-suivant").textContent = i === etapesOnb.length - 1 ? "Commencer" : "Suivant"
    piloter({ emotion: EMOTIONS_ONB[i][0], bulle: EMOTIONS_ONB[i][1] })
}
function finirOnboarding() {
    memoire("kora-onb", "1")
    if (etatAvantOnb === "actif") { app.classList.remove("onb"); app.classList.add("actif"); etatAvantOnb = null; ecran("s-chat"); piloter({ emotion: "content", bulle: "" }); return }
    entrerDiscussion()
}
function revoirOnboarding() {
    fermerApropos()
    etatAvantOnb = app.classList.contains("actif") ? "actif" : "vide"
    app.classList.remove("vide", "actif")
    app.classList.add("onb")
    ecran("s-onb")
    montrerEtape(0)
}
$("onb-suivant").addEventListener("click", () => (etapeOnb < etapesOnb.length - 1 ? montrerEtape(etapeOnb + 1) : finirOnboarding()))
$("onb-passer").addEventListener("click", finirOnboarding)
{
    let x0 = null
    const fenetre = $("onb-fenetre")
    fenetre.addEventListener("pointerdown", (e) => { x0 = e.clientX })
    fenetre.addEventListener("pointerup", (e) => {
        if (x0 === null) return
        const dx = e.clientX - x0
        x0 = null
        if (dx < -50 && etapeOnb < etapesOnb.length - 1) montrerEtape(etapeOnb + 1)
        if (dx > 50 && etapeOnb > 0) montrerEtape(etapeOnb - 1)
    })
}
function entrerDiscussion() {
    ecran("s-chat")
    app.classList.remove("onb")
    if (!app.classList.contains("actif")) app.classList.add("vide")
    piloter({ emotion: "content", bulle: "Montre-moi le message !" })
    if (!tactile()) setTimeout(() => saisie.focus(), 450)
}

/* ================= service fon : traduction ================= */
let clientFon = null
const DELAI_TRADUCTION = 25000 // au-delà, on considère que le service ne répond pas
const DELAI_ASSISTANT = 60000
// Le service en ligne (Space Hugging Face) peut refuser (quota GPU gratuit dépassé) ou ne jamais répondre :
// on ne laisse jamais l'utilisateur attendre sans fin.
function avecDelai(promesse, ms) {
    let minuterie
    const delai = new Promise((_, non) => { minuterie = setTimeout(() => non(new Error("délai dépassé")), ms) })
    return Promise.race([promesse, delai]).finally(() => clearTimeout(minuterie))
}
/* ================= mode hors ligne =================
   L'essentiel (verdict, raisons, conseil, lecture des captures, réponses écrites à la main) tourne
   dans le téléphone. Le service en ligne (fon automatique, voix fon, assistant libre) n'est qu'un plus :
   il est indisponible s'il est désactivé (SPACE_FON vide), sans réseau, ou s'il vient de ne pas répondre. */
const PAUSE_APRES_PANNE = 120000
let dernierePanne = 0
/* Connexion réelle. `navigator.onLine` ment souvent (vrai sur un Wi-Fi sans internet, faux dans
   certaines WebView alors que tout marche) : on le confirme par une petite requête vers Hugging Face,
   qui héberge le service. Résultat : « En ligne » / « Hors ligne » dans l'en-tête, et un toast au changement. */
const SONDE_CONNEXION = "https://huggingface.co/favicon.ico"
let connecte = navigator.onLine !== false, connexionConnue = false, minuterieSonde = 0, sondeEnCours = null
function sonderConnexion() {
    if (sondeEnCours) return sondeEnCours
    clearTimeout(minuterieSonde)
    const sonde = (async () => {
        let ok = false
        // « pas de réseau du tout » (mode avion) est fiable : on le croit sans sonder ; seul « connecté » doit être vérifié
        if (navigator.onLine !== false) try {
            const ctrl = new AbortController(), arret = setTimeout(() => ctrl.abort(), 6000)
            await fetch(`${SONDE_CONNEXION}?t=${Date.now()}`, { mode: "no-cors", cache: "no-store", signal: ctrl.signal })
            clearTimeout(arret)
            ok = true
        } catch (_) {}
        majConnexion(ok)
        minuterieSonde = setTimeout(sonderConnexion, ok ? 60000 : 15000)
        return ok
    })()
    // libérée après l'affectation : une sonde qui finit tout de suite (mode avion) ne bloque plus les suivantes
    sondeEnCours = sonde.finally(() => { if (sondeEnCours === suivie) sondeEnCours = null })
    const suivie = sondeEnCours
    return sondeEnCours
}
function majConnexion(ok) {
    const avant = connecte, connuAvant = connexionConnue
    connecte = ok; connexionConnue = true
    if (ok && !avant) dernierePanne = 0 // retour du réseau : on redonne sa chance au service
    const puce = $("reseau")
    if (puce) {
        puce.dataset.etat = ok ? "en-ligne" : "hors-ligne"
        $("reseau-txt").textContent = ok ? "En ligne" : "Hors ligne"
    }
    majHorsLigne()
    if (connuAvant && avant !== ok) toast(ok ? "Connexion rétablie : le fon et la voix sont de nouveau disponibles."
        : "Tu es hors connexion. La vérification marche quand même.")
}
const serviceDispo = () => !!SPACE_FON && connecte && Date.now() - dernierePanne > PAUSE_APRES_PANNE
let minuterieHorsLigne = 0
function majHorsLigne() {
    const ligne = $("hors-ligne")
    if (!ligne) return
    clearTimeout(minuterieHorsLigne)
    const texte = $("hors-ligne-txt")
    if (!connecte) { // vraiment sans internet
        ligne.hidden = false; ligne.classList.remove("service")
        texte.textContent = "Hors connexion : la vérification marche quand même. Le fon revient avec internet."
        return
    }
    // connecté : on ne parle de rien, sauf si le service en ligne vient de ne pas répondre
    ligne.hidden = !SPACE_FON || serviceDispo()
    ligne.classList.add("service")
    texte.textContent = "Tu es connecté, mais le service en ligne de KORA ne répond pas pour l'instant. La vérification marche quand même."
    if (!ligne.hidden) minuterieHorsLigne = setTimeout(majHorsLigne, dernierePanne + PAUSE_APRES_PANNE - Date.now() + 50)
}
function panneDuService() { dernierePanne = Date.now(); majHorsLigne(); sonderConnexion() }
addEventListener("online", sonderConnexion)
addEventListener("offline", () => { majConnexion(false); sonderConnexion() })
document.addEventListener("visibilitychange", () => { if (!document.hidden) sonderConnexion() })
majHorsLigne()
sonderConnexion()

async function appelerService(route, donnees, ms) {
    try {
        if (!SPACE_FON) throw new Error("fon désactivé")
        if (!connecte) throw new Error("hors ligne") // inutile d'attendre un délai : pas de réseau
        if (!clientFon) {
            const { Client } = await import(GRADIO)
            clientFon = await Client.connect(SPACE_FON)
        }
        return await avecDelai(clientFon.predict(route, donnees), ms)
    } catch (e) {
        clientFon = null // au prochain essai, on se reconnecte
        if (!/fon désactivé/.test(String(e?.message || e))) panneDuService()
        throw e
    }
}
/** Traduit en fon les phrases d'une réponse, sans jamais retarder le verdict : au plus 8 s,
 *  et pas du tout si le service vient d'échouer (la réponse s'affiche alors en français). */
async function enFonSiPossible(phrases) {
    if (!serviceDispo()) {
        // sans le service : seulement les traductions humaines (fon.json), jamais d'attente
        if (phrases.some((p) => p && !fonDe(p))) return
    }
    try { await avecDelai(enFon(phrases), 8000) } catch (_) { panneDuService() }
}
async function serviceFon() { // gardé pour le préchauffage : se connecter sans attendre une réponse
    if (!SPACE_FON) throw new Error("fon désactivé")
    if (!connecte) throw new Error("hors ligne")
    if (!clientFon) { const { Client } = await import(GRADIO); clientFon = await Client.connect(SPACE_FON) }
    return clientFon
}
/** Une phrase honnête sur la panne, selon l'erreur reçue. */
function panneService(e) {
    const m = String(e?.message || e)
    if (/quota|runs limit|exceeded|too many/i.test(m)) return "le service en ligne de KORA est saturé (trop de demandes aujourd'hui)"
    if (/hors ligne/i.test(m)) return "tu es hors ligne"
    if (/délai/i.test(m)) return "le service en ligne de KORA met trop de temps à répondre"
    return "le service en ligne de KORA ne répond pas pour le moment"
}
async function traduire(texte, sens) {
    const r = await appelerService("/traduire", { texte, sens }, DELAI_TRADUCTION)
    return String(r.data[0] ?? "")
}

// L'assistant de KORA (modèle de langage dans le Space) : il répond aux questions, à partir du verdict.
async function demanderAssistant(question) {
    const donnees = { question, contexte: contexteVerdict(), historique: JSON.stringify(historique.slice(-8)) }
    // un grand modèle avec un vrai pass : la fonction Supabase « discuter » appelle directement son API,
    // à côté des compteurs (réserver, appeler, décompter). Les clés restent sur le serveur.
    if (modeleExterne() && !reserveGT5.demo) {
        const r = await reserveGT5.discuter({ modele: reglages.modele, ...donnees, historique: historique.slice(-8), longue: !modeleExterne().debit && !!reglages.longue })
        if (r.solde) { soldeGT5 = r.solde; majPuceModele() }
        return String(r.reponse || "").trim()
    }
    // la maquette : par le Space (seulement si GT5_ACTIF=1 y est réglé), qui garde aussi les clés
    const r = modeleExterne()
        ? await appelerService("/discuter_modele", { modele: reglages.modele, ...donnees, longue: !modeleExterne().debit && !!reglages.longue }, DELAI_ASSISTANT)
        : await appelerService("/discuter", donnees, DELAI_ASSISTANT)
    return String(r.data[0] ?? "").trim()
}
function contexteVerdict() {
    if (!dernier) return ""
    const { r, ctx } = dernier
    const qui = [ctx.expediteur && `expéditeur : ${ctx.expediteur}`, ctx.canal && `reçu par : ${ctx.canal}`,
        ctx.repondre && `on peut répondre : ${ctx.repondre}`, ctx.premier && `premier contact : ${ctx.premier}`].filter(Boolean).join(", ")
    return [
        `Message reçu : « ${dernier.texte.slice(0, 600)} »`,
        `Verdict du modèle KORA : ${STATUTS[r.niveau]} (risque ${Math.round(r.risque * 100)} %), type : ${r.niveau === "sur" ? "message normal" : r.type}.`,
        r.raisons.length ? `Raisons : ${r.raisons.join(" ")}` : "",
        r.indices.length ? `Sur l'expéditeur : ${r.indices.map((x) => x.texte).join(" ")}` : "",
        qui ? `Ce que l'utilisateur a dit de l'expéditeur : ${qui}.` : "",
        `Conseil donné : ${r.conseil}`,
    ].filter(Boolean).join("\n")
}
// Une question posée à KORA, plutôt qu'un message reçu à vérifier
const DEBUT_QUESTION = /^(est[- ]ce|comment|pourquoi|que |qu'|quoi|qui |quand|combien|o[uù] |peux|puis|dois|je peux|je dois|j'ai|on m'a|il m'a|elle m'a|mon |ma |mes |c'est quoi|c'est normal|tu |toi|aide|explique|dis[- ]moi|si |et si|comment savoir|qu'est)/i
// ce qui ressemble à un message reçu (numéro, montant, lien, long texte) est d'abord vérifié
const RESSEMBLE_SMS = /\d[\d\s.]{6,}\d|\d+\s?(f|fcfa|francs?)\b|https?:|www\.|\.(top|xyz|site|online|click|link|info|com|bj)\b|f[ée]licitations|vous avez (re[çc]u|gagn)/i
function estQuestion(fr) {
    const t = fr.trim()
    if (!(t.endsWith("?") || DEBUT_QUESTION.test(t))) return false
    return t.length <= 220 && !RESSEMBLE_SMS.test(t)
}
let assistantEnPanne = 0
// une question libre part en ligne seulement si un grand modèle (Claude, Gemini, GPT) est choisi
// dans la barre de saisie ; sinon KORA-lite répond avec ses fiches
const assistantEnLigne = () => !!modeleExterne()
async function converser(fr) {
    // KORA-lite n'est pas un modèle conversationnel : il répond aux questions d'aide qu'une fiche
    // écrite à la main couvre (reponses.js), et pour tout le reste il montre comment l'utiliser.
    const ficheSure = chercherFiche(fr)
    // un grand modèle choisi mais pas joignable (pas d'internet, service en pause) : on le dit, sans rien décompter
    const choisi = modeleChoisi()
    if (choisi && !modeleExterne()) {
        const corps = msgKora()
        dire(corps, connecte
            ? `${choisi.nom} n'est pas joignable pour le moment. Réessaie dans un instant, ou repasse sur KORA.lite dans la barre de saisie.`
            : `${choisi.nom} a besoin d'internet. Sans connexion, KORA.lite continue de vérifier tes messages dans le téléphone.`)
        piloter({ emotion: "triste", bulle: "" })
        return
    }
    if (!ficheSure.sure && !assistantEnLigne()) return pasConversationnel()
    const corps = msgKora()
    const tape = reflechir(corps)
    piloter({ emotion: "surpris", bulle: "Je réfléchis…" })
    etat("Réfléchit…")
    // 1. la fiche écrite à la main la plus proche (reponses.js) : dans le téléphone, aucun appel au serveur
    const fiche = ficheSure
    // 2. l'assistant libre en ligne (Qwen3-4B, GPU) seulement pour une question qu'aucune fiche ne couvre
    const externe = modeleExterne() // gardé : une panne du service pendant l'appel ne doit pas le faire oublier
    const enLigne = (!fiche.sure || !!externe) && assistantEnLigne() // un grand modèle choisi répond toujours
    // forfaits IA : un grand modèle demande un pass (ou le débit réduit). Rien n'est décompté avant la réponse.
    const cout = externe ? (externe.debit ? 1 : coutDemande(reglages.longue)) : 0
    if (enLigne && externe) {
        await majSolde()
        const n = externe.debit ? soldeGT5.debitRestant : soldeGT5.parModele[externe.id] || 0
        if (n < cout) {
            tape.remove()
            etat(dernier ? ETATS[dernier.r.niveau] : "Prêt à vérifier", dernier ? dernier.r.niveau : "pret")
            piloter({ emotion: "triste", bulle: "" })
            return proposerPass(corps, externe, n, fr)
        }
        await resumerSiBesoin(corps) // règle 2 : 20 messages au plus par conversation
    }
    const patience = enLigne ? setTimeout(() => dire(corps, "Je réfléchis… La première fois, ça peut prendre jusqu'à une minute.", { classe: "doux", traduire: false }), 7000) : 0
    let reponse = ""
    // l'assistant en ligne (GPU gratuit) peut être saturé : après un refus, on ne le réessaie pas avant 10 min
    if (enLigne && Date.now() - assistantEnPanne > 600000) {
        try {
            reponse = await demanderAssistant(fr)
            if (reponse && externe) await decompter(corps, externe, cout) // payé seulement si la réponse est arrivée
        } catch (e) {
            reponse = ""
            // le serveur a refusé faute de solde (dépensé sur un autre téléphone, par exemple) : on propose les pass
            if (externe && e?.statut === 402) {
                clearTimeout(patience)
                tape.remove()
                await majSolde()
                etat(dernier ? ETATS[dernier.r.niveau] : "Prêt à vérifier", dernier ? dernier.r.niveau : "pret")
                return proposerPass(corps, externe, externe.debit ? soldeGT5.debitRestant : soldeGT5.parModele[externe.id] || 0, fr)
            }
            if (/quota|runs limit|exceeded|too many/i.test(String(e?.message || e))) assistantEnPanne = Date.now()
        }
    }
    // un grand modèle qui n'a pas répondu : on le dit simplement (une fiche anti-arnaque n'aurait pas de sens ici)
    if (!reponse && externe) reponse = `${externe.nom} n'est pas joignable pour le moment. Réessaie dans un instant, ou repasse sur KORA.lite dans la barre de saisie.`
    // sinon : la fiche, ou les deux règles d'or (jamais un message d'erreur)
    if (!reponse) reponse = fiche.reponse
    if (modeFon()) await enFonSiPossible([reponse])
    clearTimeout(patience)
    corps.querySelectorAll(".texte.doux").forEach((n) => n.remove())
    tape.remove()
    etat(dernier ? ETATS[dernier.r.niveau] : "Prêt à vérifier", dernier ? dernier.r.niveau : "pret")
    historique.push({ role: "user", content: fr }, { role: "assistant", content: reponse })
    dire(corps, reponse)
    piloter({ emotion: "content", bulle: "" })
    if (attente) return redemander(true)
    if (dernier) suite(corps)
}

// Phrases de KORA en fon : traduction humaine (fon.json) d'abord, sinon automatique, gardée en mémoire.
const cacheFon = new Map()
const fonDe = (fr) => fonHumain[fr] || cacheFon.get(fr) || null
async function enFon(phrases) {
    const manque = [...new Set(phrases.filter((p) => p && !fonDe(p)))]
    for (let i = 0; i < manque.length; i += 14) {
        const lot = manque.slice(i, i + 14)
        const lignes = (await traduire(lot.join("\n"), "français→fon")).split("\n")
        lot.forEach((p, k) => { const f = (lignes[k] || "").trim(); if (f) cacheFon.set(p, f) })
    }
    return phrases.map(fonDe)
}
let prechauffage = null
function prechaufferFon() {
    // traduit d'avance toutes les phrases de KORA, en tâche de fond
    if (!prechauffage && kora) prechauffage = enFon(toutesLesPhrases(kora.m.regles)).catch(() => { prechauffage = null })
    return prechauffage
}

// Repérer un message écrit en fon : lettres propres au fon, ou plusieurs mots fon sans mots français
const LETTRES_FON = /[ɛɔɖƐƆƉε]/ // ε (epsilon grec) : beaucoup de claviers de téléphone l'utilisent pour écrire ɛ
const MOTS_FON = /(?:^|[\s,.!?])(akw[eɛ]|gb[eɛ]|ny[eɛ]|xw[eé]|hwenu|w[eɛ]|ɖ[oò]|n[uǔú]|b[oɔ]|kp[oɔ]n|w[aá]|y[iì]|mi|ji|ganj[eɛ]|towe|nɔ|nyi)(?=$|[\s,.!?])/gi
const MOTS_FR = /(?:^|[\s,.!?'])(le|la|les|de|des|du|et|est|vous|tu|je|un|une|pour|sur|votre|ton|mon|pas|que|qui|avec|ce|à|en)(?=$|[\s,.!?])/gi
// Clairement du français : au moins deux petits mots français, plus que de mots fon, et aucune lettre fon.
// En mode fon, c'est le SEUL cas où l'on ne traduit pas : beaucoup de gens écrivent le fon sans ɛ ɔ ɖ.
function estFrancais(t) {
    if (LETTRES_FON.test(t)) return false
    const fr = (t.match(MOTS_FR) || []).length
    return fr >= 2 && fr > (t.match(MOTS_FON) || []).length
}
function estFon(t) {
    if (LETTRES_FON.test(t)) return true
    return (t.match(MOTS_FON) || []).length >= 3 && (t.match(MOTS_FR) || []).length <= 1
}

function majLangue() {
    $("langue-txt").textContent = modeFon() ? "FON" : "FR"
    $("langue").setAttribute("aria-pressed", String(modeFon()))
    $("langue").title = modeFon() ? "Écrire en français" : "Écrire en fon"
    saisie.placeholder = modeVerif ? "Colle le message à vérifier…" : modeFon() ? "Écris en fon…" : "Écris à KORA…"
    $("clavier-fon").hidden = !modeFon()
}

/* ================= le clavier fon : lettres et tons absents de la plupart des claviers ================= */
// Les tons sont des accents « combinants » : ils se posent sur la lettre juste avant le curseur (ɛ + ǎ → ɛ̌).
$("clavier-fon").addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault() }) // garde le clavier ouvert
$("clavier-fon").addEventListener("click", (e) => {
    const b = e.target.closest("button")
    if (!b) return
    const ajout = b.dataset.car || b.dataset.ton
    const debut = saisie.selectionStart ?? saisie.value.length
    const fin = saisie.selectionEnd ?? debut
    if (b.dataset.ton && debut === 0) return // pas de lettre où poser le ton
    saisie.setRangeText(ajout, debut, fin, "end")
    saisie.focus()
    saisie.dispatchEvent(new Event("input", { bubbles: true })) // active le bouton Envoyer, ajuste la hauteur
})
function activerFon() {
    langue = "fon"
    majLangue()
    serviceFon().then(prechaufferFon).catch(() => {})
}
$("langue").addEventListener("click", () => {
    if (modeFon()) { langue = "fr"; majLangue(); piloter({ emotion: "content", bulle: "On parle français." }) }
    else { activerFon(); piloter({ emotion: "joyeux", bulle: "On parle fon !" }) }
    saisie.focus()
})

/* ================= fil de discussion ================= */
function passerActif() {
    if (app.classList.contains("actif")) return
    app.classList.remove("vide")
    app.classList.add("actif")
    $("accueil").hidden = true
}
function defiler() {
    requestAnimationFrame(() => fil.scrollTo({ top: fil.scrollHeight, behavior: calme() ? "auto" : "smooth" }))
}
function msgMoi(texte, { image, petit } = {}) {
    passerActif()
    const d = el("div", "msg-moi")
    if (image) { const img = el("img"); img.src = image; img.alt = "Capture d'écran envoyée"; d.append(img) }
    if (texte) d.append(document.createTextNode(texte))
    if (petit) { const s = el("span", "petit"); s.textContent = petit; d.append(s) }
    fil.append(d)
    defiler()
    return d
}
function msgKora() {
    passerActif()
    const d = el("div", "msg-kora")
    d.innerHTML = `<div class="corps"></div><button type="button" class="lire" aria-label="Écouter la réponse de KORA" title="Écouter">${IC_HP}</button>`
    d.querySelector(".lire").addEventListener("click", (e) => lireMessages([d], e.currentTarget))
    fil.append(d)
    defiler()
    return d.querySelector(".corps")
}
// Écrit une phrase de KORA. En mode fon : le fon en grand, le français en petit dessous.
function bilingue(noeud, texte, traduire = true) {
    if (!modeFon() || !traduire) { noeud.textContent = texte; return }
    noeud.innerHTML = `<span class="fon"></span><span class="fr"></span>`
    noeud.querySelector(".fr").textContent = texte
    const zone = noeud.querySelector(".fon")
    const deja = fonDe(texte)
    if (deja) { zone.textContent = deja; return }
    zone.textContent = "…"
    enFon([texte]).then(([f]) => { if (f) zone.textContent = f; else zone.remove() }).catch(() => zone.remove())
}
function dire(corps, texte, { classe = "", traduire = true } = {}) {
    const p = el("p", `texte ${classe}`.trim())
    bilingue(p, texte, traduire)
    corps.append(p)
    defiler()
    return p
}
/* ================= l'état de KORA et ce qu'il est en train de faire ================= */
const ETATS = { arnaque: "Arnaque repérée", suspect: "Message suspect", sur: "Message normal" }
function etat(texte, ton = "travail") {
    $("etat").dataset.ton = ton
    $("etat-txt").textContent = texte
}
// Montre les étapes une à une, puis les replie en une ligne qu'on peut rouvrir.
function travail(corps, etapes) {
    const ol = el("ol", "travail")
    ol.setAttribute("aria-label", "Ce que fait KORA")
    const lis = etapes.map((t) => { const li = el("li"); li.textContent = t; ol.append(li); return li })
    corps.append(ol)
    defiler()
    let i = -1
    const debut = performance.now()
    const avancer = () => {
        if (i >= 0 && lis[i]) { lis[i].classList.remove("encours"); lis[i].classList.add("fait") }
        i += 1
        if (lis[i]) { lis[i].classList.add("encours"); etat(`${lis[i].textContent}…`) }
    }
    avancer()
    return {
        avancer,
        async jusquauBout(ms = 220) { while (i < lis.length - 1) { await pause(ms); avancer() } },
        finir() {
            while (i < lis.length) avancer()
            const duree = ((performance.now() - debut) / 1000).toFixed(1).replace(".", ",")
            const d = el("details", "resume-travail")
            d.innerHTML = `<summary>Vérifié en ${duree} s · ${lis.length} étapes</summary>`
            d.append(ol)
            corps.prepend(d)
        },
        retirer() { ol.remove() },
    }
}

/* ================= historique (reste sur le téléphone) ================= */
const CLE_HISTO = "kora-historique"
function lireHisto() { try { return JSON.parse(memoire(CLE_HISTO) || "[]") } catch (_) { return [] } }
function noterHisto(texte, r) {
    if (!reglages.histo) return
    const liste = lireHisto()
    liste.unshift({ t: Date.now(), niveau: r.niveau, pct: Math.round(r.risque * 100), extrait: texte.slice(0, 600) })
    memoire(CLE_HISTO, JSON.stringify(liste.slice(0, 30)))
}
function afficherHisto() {
    const ol = $("histo")
    ol.innerHTML = ""
    const liste = lireHisto()
    if (!liste.length) { ol.innerHTML = `<li class="histo-vide">Pas encore de vérification. Envoie un message à KORA.</li>`; return }
    const quand = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    for (const h of liste) {
        const li = el("li")
        li.innerHTML = `<span class="statut" style="--c:${COULEURS[h.niveau]}">${STATUTS[h.niveau]} · ${h.pct} %</span><q>${echapper(h.extrait)}</q><time>${quand.format(h.t)}</time>`
        ol.append(li)
    }
}
$("fermer-histo").addEventListener("click", () => fermerFeuille($("voile-histo")))
$("vider-histo").addEventListener("click", () => { memoire(CLE_HISTO, "[]"); afficherHisto(); toast("Historique effacé") })

function reflechir(corps) {
    const t = el("div", "tape")
    t.setAttribute("role", "status")
    t.setAttribute("aria-label", "KORA réfléchit")
    t.innerHTML = "<i></i><i></i><i></i>"
    corps.append(t)
    defiler()
    return t
}
// Réponses rapides. Le choix reçoit (valeur, libellé affiché, libellé français).
function puces(corps, liste, choisir) {
    retirerPuces()
    const zone = el("div", "puces")
    zone.id = "puces-actives"
    for (const [label, valeur] of liste) {
        const b = el("button")
        b.type = "button"
        const affiche = (modeFon() && fonDe(label)) || label
        b.textContent = affiche
        if (affiche !== label) b.title = label
        b.addEventListener("click", () => { retirerPuces(); choisir(valeur, affiche, label) })
        zone.append(b)
    }
    corps.append(zone)
    defiler()
}
function retirerPuces() {
    const z = $("puces-actives")
    if (z) { z.classList.add("fini"); z.removeAttribute("id") }
}

/* ================= carte de verdict ================= */
function phrasesCarte(r) {
    return [STATUTS[r.niveau], r.niveau === "sur" ? PH.normal : r.type, ...r.raisons, ...r.indices.map((x) => x.texte), r.conseil]
}
function carteVerdict(corps, r, { maj = false } = {}) {
    const pct = Math.round(r.risque * 100)
    const pctTexte = Math.round(r.risqueTexte * 100)
    const art = el("article", "verdict")
    art.style.setProperty("--c", COULEURS[r.niveau])
    const probas = kora.cat.map((c) =>
        `<div class="proba"><span>${echapper(kora.m.regles.noms[c])}</span><i><b style="width:${(r.probas[c] * 100).toFixed(1)}%"></b></i><span>${Math.round(r.probas[c] * 100)} %</span></div>`).join("")
    art.innerHTML = `
      <span class="statut">${STATUTS[r.niveau]} · ${pct} %</span>
      <h2>${echapper(r.niveau === "sur" ? PH.normal : r.type)}</h2>
      <div class="fon-bloc" hidden></div>
      <div class="jauge" role="img" aria-label="Risque estimé : ${pct} %"><span></span><span></span><span></span><div class="curseur"></div></div>
      <div class="jauge-legende"><span>Normal</span><span>Arnaque</span></div>
      ${maj && pct !== pctTexte ? `<p class="deux-risques">Le texte seul : ${pctTexte} %. Avec ce que tu m'as dit de l'expéditeur : ${pct} %.</p>` : ""}
      <p class="conseil"><b>Que faire :</b> ${echapper(r.conseil)}</p>
      ${r.raisons.length ? `<h3>Pourquoi</h3><ul>${r.raisons.map((x) => `<li>${echapper(x)}</li>`).join("")}</ul>` : ""}
      ${r.indices.length ? `<h3>Qui l'envoie</h3><ul class="indices">${r.indices.map((x) => `<li><span aria-hidden="true">${x.sens === "danger" ? "⚠️" : "✅"}</span><span>${echapper(x.texte)}</span></li>`).join("")}</ul>` : ""}
      <div class="actions">
        ${serviceDispo() && !modeFon() ? `<button type="button" data-a="fon">Voir en fon</button>` : ""}
        ${r.niveau === "sur" ? "" : `<button type="button" class="discret" data-a="partager">Prévenir un proche</button>`}
      </div>
      <details class="curieux"><summary>Comment KORA a décidé</summary>
        <p class="source-modele">${r.cerveau === "renforce" ? "Probabilités calculées par le cerveau renforcé (un petit réseau de neurones), sur ton téléphone :" : "Probabilités calculées par le modèle KORA-lite, sur ton téléphone :"}</p>${probas}
        <p>À partir de ${Math.round(kora.m.seuils.suspect * 100)} % de risque, le message est jugé suspect ; à partir de ${Math.round(kora.m.seuils.arnaque * 100)} %, c'est une arnaque probable.</p>
      </details>`
    corps.append(art)
    requestAnimationFrame(() => requestAnimationFrame(() => art.style.setProperty("--risque", Math.min(99, Math.max(1, pct)))))

    const boutonFon = art.querySelector('[data-a="fon"]')
    boutonFon?.addEventListener("click", () => afficherFon(r, art.querySelector(".fon-bloc"), boutonFon))
    art.querySelector('[data-a="partager"]')?.addEventListener("click", async (e) => {
        const source = dernier?.original || dernier?.texte || ""
        const msg = `⚠️ KORA a analysé ce message : ${STATUTS[r.niveau]} (risque ${pct} %).\n« ${source.slice(0, 160)} »\nConseil : ${r.conseil}\nVérifie toi aussi : ${location.origin}`
        try {
            if (navigator.share) await navigator.share({ title: "Alerte KORA", text: msg })
            else { await navigator.clipboard.writeText(msg); e.currentTarget.textContent = "Alerte copiée" }
        } catch (_) {}
    })
    // en mode fon, le verdict est d'abord dit en fon, en haut de la carte
    if (modeFon()) afficherFon(r, art.querySelector(".fon-bloc"))
    defiler()
    return art
}
async function afficherFon(r, zone, bouton) {
    if (zone.dataset.fait) { zone.hidden = false; return }
    zone.hidden = false
    zone.innerHTML = `<b>Fɔngbe</b>Traduction en fon… (la première fois, jusqu'à une minute)`
    if (bouton) bouton.disabled = true
    try {
        const lignes = (await enFon(phrasesCarte(r))).filter(Boolean)
        if (!lignes.length) throw new Error("vide")
        zone.innerHTML = `<b>Fɔngbe</b>${lignes.map((l) => `<p>${echapper(l)}</p>`).join("")}`
        zone.dataset.fait = "1"
        if (bouton) bouton.remove()
        defiler()
    } catch (e) {
        zone.innerHTML = `<b>Fɔngbe</b>Pas de traduction en fon : ${echapper(panneService(e))}. Réessaie plus tard.`
        if (bouton) bouton.disabled = false
    }
}

/* ================= analyse d'un nouveau message ================= */
async function analyserMessage(texte, { deja = false, original = null } = {}) {
    attente = null
    retirerPuces()
    if (!deja) msgMoi(texte)
    const corps = msgKora()
    const etapes = ["Je lis le message", "Je cherche les signes d'arnaque", "Je prépare ma réponse"]
    if (modeFon()) etapes.push("Je traduis en fon")
    const suivi = travail(corps, etapes)
    piloter({ emotion: "surpris", bulle: "Je regarde…" })

    const ctx = { expediteur: "", canal: "", repondre: "", premier: "" }
    const renfort = await renfortPour(texte)
    const r = kora.analyserComplet(texte, ctx, renfort)
    dernier = { texte, original, ctx, r, niveau1: r.niveau, renfort }
    noterHisto(original || texte, r)
    const question = r.niveau === "sur" ? PH.qExpediteurSur : PH.qExpediteur
    await suivi.jusquauBout(modeFon() ? 160 : 230)
    // en mode fon, on traduit tout le tour d'un seul coup avant de répondre
    if (modeFon()) await enFonSiPossible([...phrasesCarte(r), question, ...PUCES_EXPEDITEUR.map(([l]) => l)])
    else await pause(200)
    suivi.finir()

    carteVerdict(corps, r)
    etat(ETATS[r.niveau], r.niveau)
    piloter({ emotion: r.emotion, bulle: BULLES[r.niveau], gratter: r.niveau === "sur" })
    await pause(400)
    dire(corps, question)
    attente = { type: "expediteur" }
    puces(corps, PUCES_EXPEDITEUR, (v, affiche, fr) => { msgMoi(affiche); choisirExpediteur(v, fr) })
}

/* ================= questions sur l'expéditeur ================= */
const OPERATEUR = /mobile ?money|momo|mtn|moov|celtiis|wave|flooz|banque|ecobank|orabank|\bboa\b|\buba\b|nsia|coris/

function deviner(t) {
    if (/sais pas|aucune id[ée]e|je ne sais/.test(t)) return "nsp"
    if (/(ne|n')\s*(le|la|l'|les)?\s*connais (pas|point)|connais pas|inconnu|jamais vu|premi[eè]re fois/.test(t)) return "inconnu"
    if (/proche|\bami\b|amie|famille|fr[eè]re|s[oœ]eur|maman|papa|m[eè]re|p[eè]re|cousin|tante|oncle|coll[eè]gue|mon mari|ma femme|je (le|la) connais/.test(t)) return "proche"
    if (/whats ?app|\bwa\b/.test(t)) return "whatsapp"
    if ((t.match(/\d/g) || []).length >= 7 || /num[ée]ro/.test(t)) return "numero"
    if (t.length <= 40 && (/\bnom\b/.test(t) || OPERATEUR.test(t))) return "nom"
    if (t.length <= 40 && /appel/.test(t)) return "appel"
    return null
}
function ouiNon(t) {
    if (/sais pas|je ne sais|peut-[êe]tre/.test(t)) return ""
    if (/premi[eè]re/.test(t)) return "oui"
    if (/\b(non|nan|no|jamais|connais)\b/.test(t)) return "non"
    if (/\b(oui|ouais|yes|bien s[uû]r|exact|en effet)\b/.test(t)) return "oui"
    return null
}
async function nouveauTour(phrases = []) {
    const corps = msgKora()
    const tape = reflechir(corps)
    if (modeFon() && phrases.length) await enFonSiPossible(phrases)
    else await pause(400)
    tape.remove()
    return corps
}

async function choisirExpediteur(choix, texte) {
    const ctx = dernier.ctx
    if (choix === "nsp") {
        attente = null
        const corps = await nouveauTour([PH.nsp, ...PUCES_SUITE.map(([l]) => l)])
        dire(corps, PH.nsp)
        return suite(corps)
    }
    if (choix === "proche") { ctx.premier = "non"; return reAnalyser() }
    if (choix === "inconnu") { ctx.premier = "oui"; return reAnalyser() }
    if (choix === "appel") { ctx.canal = "appel"; ctx.repondre = "oui"; return reAnalyser() }
    if (choix === "numero") {
        const numero = (texte.match(/\+?\d[\d\s.-]{6,}\d/) || [])[0]
        ctx.expediteur = numero ? numero.trim() : "+229 01 00 00 00 00"
        ctx.canal = ctx.canal || "sms"
        return reAnalyser()
    }
    if (choix === "whatsapp") {
        ctx.canal = "whatsapp"
        ctx.repondre = "oui"
        attente = { type: "premier" }
        const corps = await nouveauTour([PH.qPremier, ...PUCES_PREMIER.map(([l]) => l)])
        dire(corps, PH.qPremier)
        return puces(corps, PUCES_PREMIER, (v, affiche) => { msgMoi(affiche); finirQuestion("premier", v) })
    }
    if (choix === "nom") {
        const nom = /^(un nom|nom)\b/i.test(texte.trim()) ? "" : texte.trim()
        if (nom) return demanderReponse(nom)
        attente = { type: "nom" }
        const corps = await nouveauTour([PH.qNom])
        dire(corps, PH.qNom)
        return puces(corps, [["MobileMoney", "MobileMoney"], ["MTN MoMo", "MTN MoMo"], ["Moov Money", "Moov Money"], ["Celtiis Cash", "Celtiis Cash"]],
            (v) => { msgMoi(v); demanderReponse(v) })
    }
}
async function demanderReponse(nom) {
    dernier.ctx.expediteur = nom
    dernier.ctx.canal = dernier.ctx.canal || "sms"
    attente = { type: "repondre" }
    const corps = await nouveauTour([PH.qRepondre, ...PUCES_REPONDRE.map(([l]) => l)])
    dire(corps, PH.qRepondre)
    puces(corps, PUCES_REPONDRE, (v, affiche) => { msgMoi(affiche); finirQuestion("repondre", v) })
}
async function redemander(silencieux = false) {
    const listes = {
        expediteur: [PUCES_EXPEDITEUR, (v, affiche, fr) => { msgMoi(affiche); choisirExpediteur(v, fr) }],
        repondre: [PUCES_REPONDRE, (v, affiche) => { msgMoi(affiche); finirQuestion("repondre", v) }],
        premier: [PUCES_PREMIER, (v, affiche) => { msgMoi(affiche); finirQuestion("premier", v) }],
    }
    const [liste, choisir] = listes[attente.type] || listes.expediteur
    if (silencieux) { puces(fil.lastElementChild.querySelector(".corps") || msgKora(), liste, choisir); return }
    const corps = await nouveauTour([PH.pasCompris])
    piloter({ emotion: "surpris", bulle: "Hein ?" })
    dire(corps, PH.pasCompris)
    puces(corps, liste, choisir)
}
function finirQuestion(champ, valeur) {
    dernier.ctx[champ] = valeur
    reAnalyser()
}
async function reAnalyser() {
    attente = null
    const r = kora.analyserComplet(dernier.texte, dernier.ctx, dernier.renfort)
    const intro = r.niveau !== dernier.niveau1 ? PH.change : PH.confirme
    dernier.r = r
    const corps = await nouveauTour([intro, ...phrasesCarte(r), ...PUCES_SUITE.map(([l]) => l)])
    dire(corps, intro)
    carteVerdict(corps, r, { maj: true })
    etat(ETATS[r.niveau], r.niveau)
    piloter({ emotion: r.emotion, bulle: BULLES[r.niveau], gratter: r.niveau === "sur" })
    await pause(300)
    suite(corps)
}

/* ================= questions de suivi ================= */
function suite(corps) {
    const liste = [...PUCES_SUITE]
    if (serviceDispo() && !modeFon()) liste.push(["En fon", "fon"])
    puces(corps, liste, (v, affiche) => { msgMoi(affiche); repondreIntention(v) })
}
function lireIntention(t) {
    if (/(d[ée]j[àa]|j'ai) ?(pay|envoy|donn|transf|tap)|trop tard|donn[ée] (le|mon) code|j'ai pay/.test(t)) return "urgence"
    if (/pourquoi|comment tu sais|explique|c'est quoi le probl/.test(t)) return "pourquoi"
    if (/que faire|quoi faire|je fais quoi|conseil|aide[- ]moi/.test(t)) return "faire"
    if (/en fon|fɔngbe|fongbe|traduis|traduction/.test(t)) return "fon"
    if (/^(merci|ok|okay|d'accord|super|cool|top|parfait|c'est bon)\b/.test(t)) return "merci"
    return null
}
async function repondreIntention(type) {
    const r = dernier.r
    const raisons = [...r.raisons, ...r.indices.map((x) => x.texte)]
    const aDire = {
        urgence: [PH.urgence, ...ETAPES_URGENCE],
        pourquoi: raisons.length ? raisons : [PH.aucun],
        faire: [r.conseil],
        merci: [PH.merci],
        fon: [],
    }[type]
    const corps = await nouveauTour([...aDire, ...PUCES_SUITE.map(([l]) => l)])
    if (type === "urgence") {
        piloter({ emotion: "triste", bulle: "On agit vite." })
        dire(corps, PH.urgence)
        const ol = el("ol", "etapes")
        for (const etape of ETAPES_URGENCE) { const li = el("li"); bilingue(li, etape); ol.append(li) }
        corps.append(ol)
        defiler()
    } else if (type === "fon") {
        const bloc = el("div", "fon-bloc")
        corps.append(bloc)
        await afficherFon(r, bloc)
    } else if (type === "merci") {
        piloter({ emotion: "joyeux", bulle: "Avec plaisir !", gratter: true })
        dire(corps, PH.merci)
        return
    } else {
        for (const phrase of aDire) dire(corps, phrase)
    }
    suite(corps)
}

/* ================= envoi depuis la barre ================= */
async function envoyer(brut, { vocal = false, fr: frVocal = null } = {}) {
    const texte = brut.trim()
    if (!texte) return
    saisie.value = ""
    ajusterSaisie()
    await pret
    if (!kora) return
    retirerPuces()
    voix.arreter()
    reponseVocale = vocal // on t'a parlé : KORA te répond à voix haute

    // un message écrit en fon passe en mode fon tout seul
    let annonceFon = false
    if (!modeFon() && SPACE_FON && estFon(texte)) { activerFon(); annonceFon = true }

    // en mode fon : on montre le message, puis on le traduit en français pour le comprendre
    let fr = texte
    let affiche = false
    // en mode fon, tout message passe par la traduction, sauf s'il est clairement en français
    // (un SMS d'arnaque collé tel quel) : celui-là est analysé directement dans le téléphone.
    // Un vocal fon arrive déjà affiché et traduit par l'oreille fon.
    if (frVocal !== null) { fr = frVocal || texte; affiche = true }
    else if (modeFon() && !estFrancais(texte)) {
        const bulleMoi = msgMoi(texte, { petit: "Fɔngbe" })
        affiche = true
        const corps = msgKora()
        const tape = reflechir(corps)
        piloter({ emotion: "surpris", bulle: "Je traduis le fon…" })
        etat("Traduit le fon…")
        try {
            fr = await traduire(texte, "fon→français")
        } catch (e) {
            tape.remove()
            dire(corps, `Je n'arrive pas à traduire ce message en fon : ${panneService(e)}. Écris-le en français (ou colle le SMS tel quel), je le vérifie tout de suite dans ton téléphone.`, { traduire: false })
            if (annonceFon) { langue = "fr"; majLangue() } // on n'a pas pu passer en fon : on reste en français
            etat("Prêt à vérifier", "pret")
            piloter({ emotion: "triste", bulle: "" })
            return
        }
        tape.remove()
        if (annonceFon) dire(corps, PH.fonActif, { traduire: false })
        if (!corps.children.length) corps.closest(".msg-kora").remove()
        const trad = el("span", "petit")
        trad.textContent = `Traduction : ${fr}`
        bulleMoi.append(trad)
        defiler()
    }
    const moi = () => { if (!affiche) msgMoi(texte) }
    const t = fr.toLowerCase()

    // 0. le récit d'un appel que KORA n'a pas pu entendre
    if (appel?.etape === "recit") { moi(); appel.texte = fr; return questionQui() }

    // 1. réponse à une question de KORA
    if (attente && dernier) {
        // une vraie question passe avant tout : « … sur WhatsApp, il peut encore me nuire ? » n'est pas une réponse
        if (fr.length > 20 && estQuestion(fr)) { moi(); return converser(fr) } // en ligne ou non : converser a ses réponses locales
        if (attente.type === "expediteur") {
            const choix = deviner(t)
            if (choix) { moi(); return choisirExpediteur(choix, fr) }
        } else if (attente.type === "nom" && fr.length <= 40) {
            moi(); return demanderReponse(fr)
        } else if (attente.type === "repondre" || attente.type === "premier") {
            const v = ouiNon(t)
            if (v !== null) { moi(); return finirQuestion(attente.type, v) }
        }
        // une réponse courte que KORA ne comprend pas : il repose sa question au lieu d'analyser
        if (fr.length < 40 && !lireIntention(t)) { moi(); return redemander() }
    }
    // 1 bis. un grand modèle choisi dans la barre de saisie (offre GT5) : il répond à tout ce qu'on lui écrit,
    // sauf quand on a demandé « Vérifier un message » (KORA.lite, dans le téléphone)
    if (modeleChoisi() && !modeVerif) { attente = null; moi(); return converser(fr) }
    // 2. question de suivi sur le dernier message
    if (dernier && fr.length < 70) {
        const intention = lireIntention(t)
        const libre = assistantEnLigne() && fr.length > 25 && (intention === "pourquoi" || intention === "faire")
        if (intention && !libre) { attente = null; moi(); return repondreIntention(intention) }
    }
    // 3. salutation, « comment tu vas ? » : KORA-lite n'est pas un modèle conversationnel, il le montre
    if (fr.length < 60 && /^(bonjour|bonsoir|salut|hello|coucou|bjr|bsr|slt|yo|cc)\b/.test(t)) {
        moi()
        return pasConversationnel()
    }
    // 4. un message à vérifier : seulement quand on l'a demandé (« Vérifier un message », « Écrire ou coller »)
    if (modeVerif) { activerVerif(false); return analyserMessage(fr, { deja: affiche, original: affiche ? texte : null }) }
    // 5. un SMS collé tel quel (montant, lien, « vous avez reçu »…) : KORA propose de le vérifier, sans l'imposer
    if (ressembleMessageRecu(fr)) { moi(); return proposerVerif(fr, affiche ? texte : null) }
    // 6. sinon, on discute : l'analyse se fait sur une capture, un appel suivi, ou quand on la demande
    moi()
    return discuter(fr)
}

/* ================= « modèle non conversationnel » =================
   Chaque fois qu'on essaie de bavarder avec KORA (bonjour, comment tu vas, question hors sujet),
   une petite carte s'affiche par-dessus : une mini-animation (on tape « Coucou, bonjour, comment tu vas ? »,
   KORA apparaît, une barre rouge barre le message, croix rouge « Modèle non conversationnel »)
   et les trois façons de s'en servir : capture, message reçu, appel. */
const PH_NON_CONV = "Je ne suis pas un modèle conversationnel : on ne peut pas discuter avec moi. Envoie-moi une capture, un message reçu ou un appel qui ressemble à une arnaque, et je te dis quoi faire."
let ncRetour = null
async function pasConversationnel() {
    const corps = await nouveauTour([PH_NON_CONV])
    dire(corps, PH_NON_CONV)
    piloter({ emotion: "surpris", bulle: "" })
    etat(dernier ? ETATS[dernier.r.niveau] : "Prêt à vérifier", dernier ? dernier.r.niveau : "pret")
    montrerNonConv()
}
function montrerNonConv() {
    const voile = $("non-conv")
    if (!voile) return
    ncRetour = document.activeElement
    voile.hidden = false
    // l'animation repart du début à chaque ouverture
    const scene = voile.querySelector(".nc-scene")
    scene.replaceWith(scene.cloneNode(true))
    voile.querySelector(".nc-compris").focus({ preventScroll: true })
}
function fermerNonConv() {
    const voile = $("non-conv")
    if (!voile || voile.hidden) return
    voile.hidden = true
    if (ncRetour && ncRetour.focus) ncRetour.focus({ preventScroll: true })
}
$("non-conv")?.addEventListener("click", (e) => {
    if (e.target.id === "non-conv") return fermerNonConv()
    const b = e.target.closest("[data-nc]")
    if (!b) return
    fermerNonConv()
    const quoi = b.dataset.nc
    if (quoi === "capture") $("fichier").click()
    else if (quoi === "message") { activerVerif(); saisie.value = ""; ajusterSaisie() }
    else if (quoi === "appel") suivreAppel()
})
addEventListener("keydown", (e) => { if (e.key === "Escape") fermerNonConv() })

/* ================= discuter ou vérifier ================= */
let modeVerif = false // le prochain message tapé sera vérifié
function activerVerif(oui = true) {
    modeVerif = oui
    saisie.placeholder = oui ? "Colle le message à vérifier…" : modeFon() ? "Écris en fon…" : "Écris à KORA…"
    ajusterSaisie() // un texte d'aide plus court ou plus long : la barre reprend sa hauteur (avant : elle restait haute)
    if (oui) saisie.focus()
}
function ressembleMessageRecu(fr) {
    return RESSEMBLE_SMS.test(fr) || (fr.length > 140 && /\b(code|pin|compte|transfert|retrait|d[ée]p[ôo]t|solde|fcfa)\b/i.test(fr))
}
async function proposerVerif(fr, original) {
    const q = "On dirait un message que tu as reçu. Tu veux que je le vérifie ?"
    const choix = [["Oui, vérifie-le", "oui"], ["Non, on discute", "non"]]
    const corps = await nouveauTour([q, ...choix.map(([l]) => l)])
    dire(corps, q)
    puces(corps, choix, (v, affiche) => {
        msgMoi(affiche)
        if (v === "oui") analyserMessage(fr, { deja: true, original })
        else discuter(fr)
    })
}
// les petites phrases de tous les jours : réponse tout de suite, même sans internet
const PETITES_PHRASES = [
    [/^(merci|mrc|thanks|thank you)\b/i, "Avec plaisir ! Je reste là si tu as un message, une capture ou un appel à vérifier."],
    [/(?:^|[\s,.!?])(ça va|ca va|cv|comment (tu )?vas|comment allez)(?=$|[\s,.!?])/i, null], // bavardage : fenêtre « non conversationnel »
    [/\b(qui es[- ]tu|tu es qui|t'es qui|c'est quoi kora|tu sers à quoi|que sais[- ]tu faire)\b/i, "Je suis KORA, ton assistant contre les arnaques numériques et les comportements suspects. Envoie-moi une capture d'écran, suis un appel avec moi, ou touche « Vérifier un message » : je te dis si c'est une arnaque et quoi faire."],
    [/^(ok|okay|d'accord|dac|super|cool|top|parfait|bien)\b[ !.]*$/i, "Parfait ! Je suis là si tu as besoin de vérifier quelque chose."],
]
async function discuter(fr) {
    const petite = fr.length < 60 && PETITES_PHRASES.find(([rx]) => rx.test(fr.trim()))
    if (petite && !petite[1]) return pasConversationnel()
    if (petite) {
        const corps = await nouveauTour([petite[1]])
        dire(corps, petite[1])
        piloter({ emotion: "joyeux", bulle: "" })
        return
    }
    // l'assistant en ligne s'il répond, sinon les réponses écrites à la main (reponses.js), dans le téléphone
    return converser(fr)
}

function ajusterSaisie() {
    saisie.style.height = "auto"
    saisie.style.height = `${Math.min(saisie.scrollHeight, 168)}px`
    $("envoyer").disabled = !saisie.value.trim()
}
saisie.addEventListener("input", ajusterSaisie)
saisie.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !tactile()) { e.preventDefault(); envoyer(saisie.value) }
})
$("formulaire").addEventListener("submit", (e) => { e.preventDefault(); envoyer(saisie.value) })

// idées : un point de départ au lieu d'une page blanche
const IC = {
    sms: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg>',
    capture: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.8"/><path d="m21 15-4.5-4.5L6 21"/></svg>',
    urgence: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20Z"/><path d="M12 10v4M12 17v.5"/></svg>',
    question: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.3-2.5 4M12 17.2v.3"/></svg>',
}
const IDEES = [
    ["sms", "Vérifier un message", "Colle le SMS ou le message WhatsApp", () => { if (!document.body.classList.contains("s-chat")) entrerDiscussion(); activerVerif() }],
    ["capture", "Envoyer une capture", "KORA lit le texte de l'image", () => $("fichier").click()],
    ["urgence", "J'ai déjà payé", "Les gestes à faire tout de suite", () => urgenceDirecte()],
    ["question", "Reconnaître un faux agent", "Les signes qui ne trompent pas", () => envoyer("Comment reconnaître un faux agent ?")],
]
for (const [ic, titre, sous, action] of IDEES) {
    const b = el("button")
    b.type = "button"
    b.innerHTML = `<span class="ic">${IC[ic]}</span><b>${echapper(titre)}</b><small>${echapper(sous)}</small>`
    b.addEventListener("click", async () => { await pret; if (kora) action() })
    $("idees").append(b)
}
async function urgenceDirecte() {
    retirerPuces()
    attente = null
    msgMoi("J'ai déjà payé ou donné mon code")
    const corps = await nouveauTour([PH.urgence, ...ETAPES_URGENCE])
    piloter({ emotion: "triste", bulle: "On agit vite." })
    etat("Urgence : on agit vite", "arnaque")
    dire(corps, PH.urgence)
    const ol = el("ol", "etapes")
    for (const e of ETAPES_URGENCE) { const li = el("li"); bilingue(li, e); ol.append(li) }
    corps.append(ol)
    defiler()
}

// nouvelle conversation
$("nouveau").addEventListener("click", () => {
    attente = null
    dernier = null
    historique = []
    for (const n of [...fil.children]) if (n.id !== "accueil") n.remove()
    $("accueil").hidden = false
    app.classList.remove("actif")
    app.classList.add("vide")
    piloter({ emotion: "content", bulle: "Montre-moi le message !" })
    etat("Prêt à vérifier", "pret")
})

/* ================= capture d'écran ================= */
let ocr = null
async function lireImage(fichier, etiquette = "Capture d'écran") {
    if (!fichier || !fichier.type.startsWith("image/")) return
    await pret
    if (!kora) return
    retirerPuces()
    attente = null
    msgMoi("", { image: URL.createObjectURL(fichier), petit: etiquette })
    const corps = msgKora()
    const ligne = dire(corps, "Je lis la capture…", { classe: "doux", traduire: false })
    const tape = reflechir(corps)
    piloter({ emotion: "surpris", bulle: "Je lis la capture…" })
    etat("Lit la capture…")
    try {
        if (!ocr) {
            ligne.textContent = "Je prépare le lecteur de texte (la première fois, quelques secondes)…"
            const module = await import(TESSERACT)
            const { createWorker } = module.default || module // tesseract.js v6 n'exporte que « default »
            ocr = await createWorker("fra", 1, {
                workerPath: DOSSIER_TESSERACT + "worker.min.js",
                corePath: DOSSIER_TESSERACT,           // le moteur LSTM, avec ou sans SIMD selon le téléphone
                langPath: DOSSIER_TESSERACT + "lang",  // fra.traineddata (4.0.0_best_int)
                gzip: false, // fichier non compressé : Android décompresse et renomme les .gz dans l'APK
                workerBlobURL: false,
                logger: (m) => { if (m.status === "recognizing text") ligne.textContent = `Je lis la capture… ${Math.round(m.progress * 100)} %` },
            })
        }
        const { data } = await ocr.recognize(fichier)
        const texte = data.text.replace(/\n{2,}/g, "\n").trim()
        tape.remove()
        if (texte.length < 8) {
            ligne.textContent = "Je ne trouve pas de texte lisible sur cette image. Essaie une capture plus nette (zoome sur le message), ou copie le message ici."
            piloter({ emotion: "triste", bulle: "" })
            etat("Prêt à vérifier", "pret")
            return
        }
        ligne.textContent = `J'ai lu : « ${texte.length > 240 ? `${texte.slice(0, 240)}…` : texte} »`
        if (surTexteCapture) { const suite = surTexteCapture; surTexteCapture = null; return suite(texte) } // capture demandée pendant un appel
        analyserMessage(texte, { deja: true })
    } catch (e) {
        console.error("Lecture de la capture :", e)
        ocr = null // on repartira de zéro au prochain essai
        tape.remove()
        ligne.textContent = "La lecture de l'image a échoué. Réessaie, ou copie le message ici."
        const detail = el("small", "detail-erreur")
        detail.textContent = `Détail technique : ${String(e?.message || e).slice(0, 160)}`
        ligne.after(detail)
        piloter({ emotion: "triste", bulle: "" })
            etat("Prêt à vérifier", "pret")
    }
}
$("joindre").addEventListener("click", () => basculerMenu())
$("fichier").addEventListener("change", (e) => { lireImage(e.target.files[0]); e.target.value = "" })
document.addEventListener("paste", (e) => {
    const img = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"))
    if (img) { e.preventDefault(); lireImage(img.getAsFile()) }
})

/* ================= partager son écran (ordinateur) ================= */
async function partagerEcran() {
    let flux
    try { flux = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }) } catch (_) { return }
    try {
        const video = el("video")
        video.muted = true
        video.srcObject = flux
        await video.play()
        await new Promise((ok) => setTimeout(ok, 500))
        const toile = el("canvas")
        toile.width = video.videoWidth
        toile.height = video.videoHeight
        toile.getContext("2d").drawImage(video, 0, 0)
        const image = await new Promise((ok) => toile.toBlob(ok, "image/png"))
        if (image) lireImage(new File([image], "ecran.png", { type: "image/png" }), "Ce que tu m'as montré de ton écran")
    } finally {
        flux.getTracks().forEach((piste) => piste.stop())
    }
}

/* ================= la bulle KORA sur les autres applis (appli Android) ================= */
async function activerBulle() {
    const corps = await nouveauTour()
    if ((await etatBulle()).active) {
        dire(corps, "La bulle est déjà active. Va dans ta messagerie, ouvre le message qui te paraît louche et touche la bulle : je vérifie ce qui est à l'écran.", { traduire: false })
        return true
    }
    if (estBureau) dire(corps, "Je vais veiller sur ton écran. La bulle apparaît dès que tu quittes cette fenêtre (ou que tu la réduis) : ouvre ton navigateur ou ta messagerie, affiche le message qui te paraît louche, puis clique sur la bulle. Je ne regarde l'écran que quand tu cliques dessus, et la capture reste sur ton ordinateur.", { traduire: false })
    else dire(corps, "Je vais te demander deux autorisations : m'afficher par-dessus les autres applis, puis voir ton écran (choisis « Tout l'écran »). Je ne regarde l'écran que quand tu touches la bulle, et la capture reste dans ton téléphone.", { traduire: false })
    const r = await demarrerBulle()
    const MOTS = {
        ok: estBureau
            ? "La bulle est prête ! Passe sur une autre fenêtre : elle flotte par-dessus. Affiche le message qui te paraît louche, puis clique sur la bulle : je lis l'écran et je te dis si c'est une arnaque. Tu peux la déplacer en la faisant glisser ; clic droit pour l'arrêter."
            : "La bulle est prête ! Va dans ta messagerie, ouvre le message qui te paraît louche, puis touche la bulle KORA : je lis l'écran et je te dis si c'est une arnaque. Pour la fermer, glisse-la sur la croix en bas de l'écran.",
        SUPERPOSITION: "Sans l'autorisation « Afficher par-dessus les autres applis », la bulle ne peut pas s'afficher. Tu peux réessayer quand tu veux depuis le menu de la mascotte.",
        CAPTURE: "Sans l'autorisation de voir l'écran, la bulle ne peut pas lire tes messages. Tu peux réessayer quand tu veux depuis le menu de la mascotte.",
    }
    dire(corps, MOTS[r] || "La bulle n'a pas pu démarrer. Réessaie dans un instant.", { traduire: false })
    piloter({ emotion: r === "ok" ? "joyeux" : "triste" })
    return r === "ok"
}

/* ================= partager depuis une autre appli (Android, appli installée) ================= */
async function expliquerPartage() {
    const corps = await nouveauTour()
    if (estBureau) {
        dire(corps, "Active la bulle KORA (menu de la mascotte) : elle flotte par-dessus tes autres fenêtres, et quand tu cliques dessus je vérifie ce qui est affiché à l'écran. Tu peux aussi coller un message ici, ou déposer une capture.", { traduire: false })
        piloter({ emotion: "joyeux", bulle: "Montre-moi tes messages !" })
        return
    }
    if (estAppli) {
        dire(corps, "Depuis n'importe quelle appli : fais une capture d'écran du message, ou sélectionne son texte, appuie sur « Partager », puis choisis KORA-lite. Encore plus simple : active la bulle KORA (menu de la mascotte), elle flotte sur tes autres applis et vérifie l'écran quand tu la touches.", { traduire: false })
        piloter({ emotion: "joyeux", bulle: "Partage-moi tes messages !" })
        return
    }
    dire(corps, "Sur Android, installe KORA (bouton ⓘ en haut, puis « Installer l'appli »). Ensuite, depuis n'importe quelle appli : fais une capture d'écran du message, ou sélectionne son texte, appuie sur « Partager », puis choisis KORA. J'analyse tout de suite.", { traduire: false })
    piloter({ emotion: "joyeux", bulle: "Partage-moi tes messages !" })
}
async function recevoirPartage() {
    // le service worker a rangé ce qui a été partagé à KORA depuis une autre appli
    if (!new URLSearchParams(location.search).has("partage") || !("caches" in window)) return false
    history.replaceState(null, "", location.pathname)
    try {
        const boite = await caches.open("kora-partage")
        const image = await boite.match("image")
        const texte = await boite.match("texte")
        await boite.delete("image")
        await boite.delete("texte")
        if (image) {
            const blob = await image.blob()
            lireImage(new File([blob], "partage.png", { type: blob.type || "image/png" }), "Partagé depuis une autre appli")
            return true
        }
        if (texte) {
            const contenu = (await texte.text()).trim()
            if (contenu) { analyserMessage(contenu); return true }
        }
    } catch (_) {}
    return false
}

/* ================= la voix de KORA ================= */
const IC_HP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>`
const voix = creerVoix({ mascotte: envoyerMascotte, service: appelerService, serviceDispo })
let reponseVocale = false // le dernier message a été dicté : KORA répond à voix haute
let boutonLecture = null
voix.capacites.then((c) => {
    document.body.classList.toggle("a-voix", c.parole || !!SPACE_FON)
    $("micro").hidden = !(c.dictee || (SPACE_FON && voix.peutEnregistrer()))
})

/** Ce que KORA dit dans une réponse : { fon: [...], fr: [...] } (le verdict : statut, type et conseil). */
function texteAParler(msg) {
    const fon = [], fr = []
    for (const n of msg.querySelector(".corps").children) {
        if (n.matches(".texte")) {
            const f = n.querySelector(".fon"), r = n.querySelector(".fr")
            if (r) { fr.push(r.textContent); if (f && f.textContent !== "…") fon.push(f.textContent) } else { fr.push(n.textContent); fon.push(null) }
        } else if (n.matches("article.verdict")) {
            const statut = n.querySelector(".statut").textContent.replace(" · ", ", risque ").replace("%", "pour cent")
            fr.push(`${statut}.`, `${n.querySelector("h2").textContent}.`, n.querySelector(".conseil").textContent)
            const lignes = [...n.querySelectorAll(".fon-bloc[data-fait] p")].map((p) => p.textContent)
            if (lignes.length) fon.push(lignes[0], lignes[1], lignes[lignes.length - 1])
        }
    }
    return { fon: fon.filter(Boolean), fr: fr.filter(Boolean), toutFon: fon.length > 0 && fon.every(Boolean) }
}
async function lireMessages(msgs, bouton = null) {
    if (bouton && bouton === boutonLecture) { voix.arreter(); return } // second appui : KORA se tait
    voix.arreter()
    const morceaux = msgs.map(texteAParler)
    const fon = morceaux.flatMap((m) => m.fon), fr = morceaux.flatMap((m) => m.fr)
    if (!fr.length) return
    boutonLecture?.classList.remove("en-cours")
    boutonLecture = bouton
    bouton?.classList.add("en-cours")
    try {
        // en mode fon, KORA parle fon (voix du service en ligne) ; s'il ne peut pas, il parle français
        if (modeFon() && serviceDispo() && fon.length) {
            try { await voix.parlerFon(fon.join(". ")); return } catch (e) { toast("Voix fon indisponible : je lis en français") }
        }
        await voix.parlerFr(fr.join(" "))
    } catch (e) {
        // pas de voix dans le téléphone et pas de voix en ligne : le texte reste affiché, rien ne bloque
        if (bouton) toast(serviceDispo() ? "La lecture à voix haute n'est pas disponible ici" : "Pas de voix sur ce téléphone sans internet : lis le texte affiché")
    } finally {
        if (boutonLecture === bouton) { bouton?.classList.remove("en-cours"); boutonLecture = null }
    }
}
// lecture automatique : quand KORA a fini de répondre (plus rien ne bouge dans le fil pendant 1,2 s)
const dejaLus = new WeakSet()
let minuterieLecture = 0
new MutationObserver(() => {
    if (!(reglages.voix || reponseVocale)) return
    clearTimeout(minuterieLecture)
    minuterieLecture = setTimeout(lireTour, 1200)
}).observe(fil, { childList: true, subtree: true, characterData: true })
function lireTour() {
    if (fil.querySelector(".tape") || [...fil.querySelectorAll(".fon")].some((f) => f.textContent === "…")) {
        minuterieLecture = setTimeout(lireTour, 800) // KORA réfléchit ou traduit encore
        return
    }
    const tous = [...fil.children]
    const dernierMoi = tous.findLastIndex((n) => n.classList.contains("msg-moi"))
    if (dernierMoi < 0) return
    const nouveaux = tous.slice(dernierMoi + 1).filter((n) => n.classList.contains("msg-kora") && !dejaLus.has(n))
    if (!nouveaux.length) return
    nouveaux.forEach((n) => dejaLus.add(n))
    lireMessages(nouveaux, nouveaux.at(-1).querySelector(".lire"))
}

// le micro : dictée en français, ou vocal en fon (l'oreille fon du service en ligne)
let ecouteEnCours = false
function marquerMicro(actif, aide = "") {
    ecouteEnCours = actif
    $("micro").classList.toggle("ecoute", actif)
    $("micro").setAttribute("aria-label", actif ? "Arrêter l'écoute" : "Parler à KORA")
    saisie.placeholder = actif ? aide : modeVerif ? "Colle le message à vérifier…" : modeFon() ? "Écris en fon…" : "Écris à KORA…"
    if (actif) piloter({ emotion: "surpris", bulle: "" })
}
function erreurMicro(e) {
    const code = e?.code || ""
    if (code === "SILENCE") return "Je n'ai rien entendu. Touche le micro et parle près du téléphone."
    if (code === "MICRO" || e?.name === "NotAllowedError") return "Autorise le micro pour parler à KORA."
    if (code === "ANNULE") return ""
    return "Le micro n'est pas disponible. Écris ton message."
}
$("micro").addEventListener("click", async () => {
    if (ecouteEnCours) { voix.arreterEcoute(); return }
    await pret
    if (!kora) return
    voix.arreter()
    if (modeFon() && serviceDispo() && voix.peutEnregistrer()) return dicterFon()
    if (!(await voix.capacites).dictee) { toast(SPACE_FON ? "Dictée en français indisponible ici : passe en fon pour parler, ou écris." : "Dictée indisponible ici : écris ton message."); return }
    dicterFr()
})
async function dicterFr() {
    const avant = saisie.value
    marquerMicro(true, "J'écoute… parle en français")
    try {
        const texte = await voix.ecouterFr((partiel) => { saisie.value = partiel; ajusterSaisie() })
        marquerMicro(false)
        if (!texte) { saisie.value = avant; ajusterSaisie(); toast("Je n'ai rien entendu"); return }
        envoyer(texte, { vocal: true })
    } catch (e) {
        marquerMicro(false)
        saisie.value = avant
        ajusterSaisie()
        const m = erreurMicro(e)
        if (m) toast(m)
    }
}
async function dicterFon() {
    marquerMicro(true, "Parle en fon… touche le micro pour finir")
    let son
    try { son = await voix.commencerEnregistrement() } catch (e) { marquerMicro(false); toast(erreurMicro(e) || "Le micro n'est pas disponible."); return }
    marquerMicro(false)
    if (son.size < 1500) { toast("Vocal trop court : touche le micro, parle, puis touche-le encore"); return }
    const bulle = msgMoi("🎤 Vocal en fon", { petit: "Fɔngbe" })
    const corps = msgKora()
    const tape = reflechir(corps)
    piloter({ emotion: "surpris", bulle: "J'écoute ton vocal…" })
    etat("Écoute le fon…")
    let compris
    try {
        compris = await voix.comprendreFon(son)
    } catch (e) {
        console.warn("KORA : écoute fon", e)
        tape.remove()
        dire(corps, `Je n'arrive pas à écouter ce vocal : ${panneService(e)}. Écris ton message (en fon ou en français), je le vérifie tout de suite.`, { traduire: false })
        etat("Prêt à vérifier", "pret")
        piloter({ emotion: "triste", bulle: "" })
        return
    }
    tape.remove()
    corps.closest(".msg-kora").remove()
    if (!compris.fon) {
        bulle.remove()
        toast("Je n'ai rien compris dans ce vocal. Réessaie plus près du téléphone.")
        etat("Prêt à vérifier", "pret")
        return
    }
    bulle.firstChild.textContent = `🎤 ${compris.fon}`
    const trad = el("span", "petit")
    trad.textContent = `Traduction : ${compris.fr || "—"}`
    bulle.append(trad)
    envoyer(compris.fon, { vocal: true, fr: compris.fr })
}

/* ================= suivre un appel ================= */
// Depuis la bulle (« Suivre un appel ») ou le menu de la mascotte : KORA écoute un appel mis en
// haut-parleur avec le micro du téléphone, s'arrête tout seul à la fin de l'appel, le transcrit
// (service en ligne), pose trois questions de contexte (qui appelait, ce qu'on t'a demandé, un message
// reçu pendant l'appel, avec sa capture), puis dit son verdict à voix haute.
// Si Android coupe le micro pendant l'appel (certains téléphones le font), KORA demande de raconter l'appel.
const QUI_APPEL = [["Un numéro inconnu", "inconnu"], ["Quelqu'un qui se dit agent (MTN, Moov, Celtiis…)", "agent"], ["Un proche ou un ami", "proche"], ["Je ne sais pas", "nsp"]]
const DEMANDE_APPEL = [["Un code ou mon PIN", "code"], ["De l'argent ou un transfert", "argent"], ["Renvoyer un dépôt « fait par erreur »", "depot"], ["Ouvrir un lien ou installer une appli", "lien"], ["Rien de tout ça", "rien"]]
const CAPTURE_APPEL = [["Envoyer une capture", "capture"], ["Non, rien reçu", "non"]]
// ce que l'utilisateur répond, dit en phrases simples : le modèle et les règles les lisent avec l'appel
const PHRASE_QUI = { agent: "Il se présente comme agent du service client Mobile Money." }
const PHRASE_DEMANDE = {
    code: "Il m'a demandé de lui donner le code secret reçu par SMS.",
    argent: "Il m'a demandé d'envoyer de l'argent par transfert.",
    depot: "Il dit qu'il a envoyé un dépôt par erreur et me demande de le renvoyer.",
    lien: "Il m'a demandé de cliquer sur un lien et d'installer une application.",
}
const Q_APPEL = {
    qui: "Qui t'a appelé ?",
    demande: "Pendant l'appel, qu'est-ce qu'on t'a demandé ?",
    capture: "As-tu reçu un SMS ou un message pendant l'appel ? Envoie-moi sa capture : je la vérifie avec l'appel.",
}
let appel = null          // l'appel suivi : { etape, langue, texte, qui, demande, capture }
let surTexteCapture = null // une capture demandée pendant le suivi d'un appel
const enMinutes = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`

async function suivreAppel() {
    await pret
    if (!kora || appel?.etape === "ecoute") return
    if (!document.body.classList.contains("s-chat")) entrerDiscussion()
    retirerPuces()
    attente = null
    voix.arreter()
    msgMoi("📞 Suivre un appel")
    const corps = msgKora()
    // en français, dans l'appli Android : la reconnaissance vocale du téléphone, sans serveur (lot 5) ;
    // sinon (fon, navigateur) : l'enregistrement transcrit par le service en ligne
    const enLigne = serviceDispo() && voix.peutEnregistrer()
    let natif = !modeFon() && voix.peutEcouterAppelFr()
    if (!natif && !enLigne) {
        dire(corps, "Je ne peux pas écouter d'appel ici. Raconte-moi ce que la personne t'a dit, je te dis si c'est une arnaque.", { traduire: false })
        appel = { etape: "recit", langue: "fr" }
        return
    }
    appel = { etape: "ecoute", langue: modeFon() ? "fon" : "fr" }
    const carte = el("div", "carte-appel")
    carte.innerHTML = `<b class="appel-titre">J'écoute ton appel</b>
      <ol><li>Mets l'appel en <b>haut-parleur</b> 🔊 : j'entends ainsi l'autre personne.</li>
      <li>Garde KORA ouvert pendant l'appel.</li>
      <li>À la fin de l'appel, je m'arrête tout seul et je te dis si c'est une arnaque.</li></ol>
      <div class="appel-direct"><span class="point" aria-hidden="true"></span><span class="chrono">0:00</span><i class="niveau" aria-hidden="true"><b></b></i></div>
      <p class="appel-entendu" hidden></p>
      <p class="appel-aide" role="status"></p>
      <div class="actions"><button type="button" data-a="fin">L'appel est fini</button><button type="button" class="discret" data-a="annuler">Annuler</button></div>`
    corps.append(carte)
    defiler()
    piloter({ emotion: "surpris", bulle: "" })
    etat("Écoute l'appel…")
    const jauge = carte.querySelector(".niveau b"), aide = carte.querySelector(".appel-aide")
    const entendu = carte.querySelector(".appel-entendu")
    const surNiveau = (n) => { jauge.style.width = `${Math.round(n * 100)}%` }
    let enreg
    try {
        if (natif) {
            try {
                enreg = await voix.ecouterAppelFr({ surNiveau, surTexte: (t) => { entendu.hidden = false; entendu.textContent = `« …${t.slice(-140)} »` } })
            } catch (e) {
                // reconnaissance du téléphone indisponible : le service en ligne, s'il est là
                console.warn("KORA : écoute de l'appel par le téléphone impossible", e?.message || e)
                if (!enLigne) throw e
                natif = false
            }
        }
        if (!natif) enreg = await voix.enregistrerAppel({ surNiveau })
    } catch (e) {
        carte.remove()
        dire(corps, `Je ne peux pas utiliser le micro : ${erreurMicro(e) || "il n'est pas disponible"}. Raconte-moi plutôt l'appel.`, { traduire: false })
        appel.etape = "recit"
        etat("Prêt à vérifier", "pret")
        return
    }
    const debut = Date.now()
    let annule = false, vuAppel = false, finAppel = 0
    const tic = setInterval(async () => {
        const s = (Date.now() - debut) / 1000
        carte.querySelector(".chrono").textContent = enMinutes(s)
        const e = await etatAppel() // dans l'appli Android : KORA voit quand l'appel commence et finit
        if (!e) return
        if (e.enCours) {
            vuAppel = true
            finAppel = 0
            aide.textContent = e.haut ? "" : "Mets le haut-parleur : sinon je n'entends que toi."
        } else if (vuAppel) {
            finAppel ||= Date.now()
            if (Date.now() - finAppel > 1500) enreg.arreter() // l'appel est fini
        } else if (s > 25) {
            aide.textContent = "Je ne vois pas encore d'appel. Lance-le, ou touche « L'appel est fini »."
        }
    }, 1000)
    carte.querySelector('[data-a="fin"]').addEventListener("click", () => enreg.arreter())
    carte.querySelector('[data-a="annuler"]').addEventListener("click", () => { annule = true; enreg.arreter() })
    const { son, duree, niveauMax, texte: texteNatif = "", echec = "" } = await enreg.fin
    clearInterval(tic)
    carte.querySelector(".actions").remove()
    aide.textContent = ""
    carte.classList.add("fini")
    carte.querySelector(".appel-titre").textContent = annule ? "Écoute annulée" : `Appel écouté (${enMinutes(duree)})`
    if (annule) { appel = null; etat("Prêt à vérifier", "pret"); piloter({ emotion: "content", bulle: "" }); return }
    reponseVocale = true // le verdict sera dit à voix haute
    if (natif) {
        // déjà transcrit par le téléphone, pendant l'appel : aucun envoi, aucune attente
        entendu.hidden = true
        if (texteNatif.replace(/\W/g, "").length < 10) {
            return demanderRecit(corps, echec ? `Je n'ai pas pu suivre l'appel : ${echec}.` : "Je n'ai pas compris ce qui s'est dit : le son était trop faible.")
        }
        return entenduAppel(corps, texteNatif, [texteNatif])
    }
    if (duree < 4 || niveauMax < 0.02) return demanderRecit(corps, "Je n'ai presque rien entendu.")

    appel.etape = "transcription"
    const tape = reflechir(corps)
    const ligne = dire(corps, `Je transcris l'appel… (environ ${Math.max(15, Math.round(duree * 0.8))} secondes)`, { classe: "doux", traduire: false })
    etat("Transcrit l'appel…")
    let tr
    try {
        tr = await voix.transcrireAppel(son, appel.langue, duree)
    } catch (e) {
        console.warn("KORA : transcription de l'appel", e)
        tape.remove(); ligne.remove()
        return demanderRecit(corps, `Je n'arrive pas à transcrire l'appel : ${panneService(e)}.`)
    }
    tape.remove(); ligne.remove()
    const texteFr = tr.fr || tr.texte
    if (texteFr.replace(/\W/g, "").length < 10) return demanderRecit(corps, "Je n'ai pas compris ce qui s'est dit : le son était trop faible.")
    return entenduAppel(corps, texteFr, appel.langue === "fon" ? [tr.texte, `Traduction : ${tr.fr}`] : [tr.texte])
}
function entenduAppel(corps, texteFr, lignes) {
    appel.texte = texteFr
    const d = el("details", "transcription")
    d.innerHTML = `<summary>Ce que j'ai entendu</summary>`
    for (const t of lignes) { const p = el("p"); p.textContent = t; d.append(p) }
    corps.append(d)
    defiler()
    return questionQui()
}
function demanderRecit(corps, raison) {
    appel.etape = "recit"
    dire(corps, `${raison} Certains téléphones coupent le micro des autres applis pendant un appel. Raconte-moi ce que la personne t'a dit : écris-le, ou touche le micro 🎤.`, { traduire: false })
    etat("Prêt à vérifier", "pret")
    piloter({ emotion: "triste", bulle: "" })
}
async function questionQui() {
    appel.etape = "questions"
    const corps = await nouveauTour([Q_APPEL.qui, ...QUI_APPEL.map(([l]) => l)])
    dire(corps, Q_APPEL.qui)
    puces(corps, QUI_APPEL, (v, affiche) => { msgMoi(affiche); appel.qui = v; questionDemande() })
}
async function questionDemande() {
    const corps = await nouveauTour([Q_APPEL.demande, ...DEMANDE_APPEL.map(([l]) => l)])
    dire(corps, Q_APPEL.demande)
    puces(corps, DEMANDE_APPEL, (v, affiche) => { msgMoi(affiche); appel.demande = v; questionCapture() })
}
async function questionCapture() {
    const corps = await nouveauTour([Q_APPEL.capture, ...CAPTURE_APPEL.map(([l]) => l)])
    dire(corps, Q_APPEL.capture)
    const choisir = (v, affiche) => {
        msgMoi(affiche)
        if (v !== "capture") { surTexteCapture = null; return verdictAppel() }
        surTexteCapture = (texte) => { appel.capture = texte; verdictAppel() }
        $("fichier").click()
        // si on referme le choix d'image sans rien choisir, on peut toujours passer
        puces(fil.lastElementChild.querySelector(".corps") || msgKora(), [["Passer", "non"]], choisir)
    }
    puces(corps, CAPTURE_APPEL, choisir)
}
async function verdictAppel() {
    const texte = [appel.texte, PHRASE_QUI[appel.qui], PHRASE_DEMANDE[appel.demande],
        appel.capture ? `Message reçu pendant l'appel : ${appel.capture}` : ""].filter(Boolean).join("\n")
    const ctx = { expediteur: "", canal: "appel", repondre: "oui",
        premier: appel.qui === "proche" ? "non" : appel.qui === "inconnu" || appel.qui === "agent" ? "oui" : "" }
    const renfort = await renfortPour(texte)
    const r = kora.analyserComplet(texte, ctx, renfort)
    dernier = { texte, original: `Appel : ${appel.texte}`, ctx, r, niveau1: r.niveau, renfort }
    noterHisto(`📞 ${appel.texte}`, r)
    appel = null
    reponseVocale = true
    const intro = r.niveau === "arnaque" ? "Cet appel ressemble à une arnaque." : r.niveau === "suspect" ? "Cet appel est suspect." : "Je ne vois pas de signe d'arnaque dans cet appel."
    const corps = await nouveauTour([intro, ...phrasesCarte(r), ...PUCES_SUITE.map(([l]) => l)])
    dire(corps, intro)
    carteVerdict(corps, r, { maj: true })
    etat(ETATS[r.niveau], r.niveau)
    piloter({ emotion: r.emotion, bulle: BULLES[r.niveau], gratter: r.niveau === "sur" })
    await pause(300)
    suite(corps)
}

/* ================= menu, feuilles et paramètres (structure reprise de Dan) ================= */
const CLE_REGLAGES = "kora-reglages"
const REGLAGES_DEFAUT = { grand: false, calme: false, histo: true, voix: false, prenom: "", modele: "lite", longue: false }
const reglages = (() => { try { return { ...REGLAGES_DEFAUT, ...JSON.parse(memoire(CLE_REGLAGES) || "{}") } } catch (_) { return { ...REGLAGES_DEFAUT } } })()
function sauverReglages() { memoire(CLE_REGLAGES, JSON.stringify(reglages)) }
function appliquerReglages() {
    document.body.classList.toggle("grand", reglages.grand)
    document.body.classList.toggle("calme", reglages.calme)
    majSalut()
}
let finToast = 0
function toast(texte) {
    const t = $("toast")
    t.textContent = texte
    t.hidden = false
    clearTimeout(finToast)
    finToast = setTimeout(() => { t.hidden = true }, 2600)
}

// le menu
function ouvrirTiroir() {
    $("tiroir").hidden = false
    $("voile-tiroir").hidden = false
    $("menu-btn").setAttribute("aria-expanded", "true")
    fermerMenu()
    $("fermer-tiroir").focus()
}
function fermerTiroir() {
    $("tiroir").hidden = true
    $("voile-tiroir").hidden = true
    $("menu-btn").setAttribute("aria-expanded", "false")
}
$("menu-btn").addEventListener("click", ouvrirTiroir)
$("fermer-tiroir").addEventListener("click", () => { fermerTiroir(); $("menu-btn").focus() })
$("voile-tiroir").addEventListener("click", fermerTiroir)

// les feuilles (historique, arnaques, paramètres, à propos)
function ouvrirFeuille(voile) { voile.hidden = false; voile.querySelector("[data-fermer], .icone-btn")?.focus() }
function fermerFeuille(voile) { voile.hidden = true }
for (const voile of document.querySelectorAll(".voile")) {
    voile.addEventListener("click", (e) => { if (e.target === voile) fermerFeuille(voile) })
    voile.querySelector("[data-fermer]")?.addEventListener("click", () => { fermerFeuille(voile); $("menu-btn").focus() })
}
document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return
    document.querySelectorAll(".voile:not([hidden])").forEach(fermerFeuille)
    if (!$("tiroir").hidden) fermerTiroir()
})

const ALLER = {
    accueil: () => { fil.scrollTo({ top: 0, behavior: calme() ? "auto" : "smooth" }); majNav("accueil") },
    // le « + » ouvre le menu des façons de montrer quelque chose à KORA (avant : celui de la mascotte)
    nouveau: () => basculerMenu(),
    discussion: () => saisie.focus(),
    verifier: () => activerVerif(),
    historique: () => { afficherHisto(); ouvrirFeuille($("voile-histo")) },
    arnaques: () => ouvrirFeuille($("voile-arnaques")),
    reglages: () => { remplirReglages(); ouvrirFeuille($("voile-reglages")) },
    apropos: () => ouvrirApropos(),
    forfaits: () => ouvrirForfaits(),
}
function majNav(cle) {
    document.querySelectorAll("#nav-bas button").forEach((b) => b.toggleAttribute("aria-current", b.dataset.nav === cle))
    document.querySelectorAll("#nav-bas button[aria-current]").forEach((b) => b.setAttribute("aria-current", "page"))
}
// la mascotte s'efface quand on fait défiler l'accueil (elle est posée sur la carte d'accroche)
fil.addEventListener("scroll", () => document.body.classList.toggle("fil-defile", fil.scrollTop > 40), { passive: true })
$("hero-capture").addEventListener("click", () => $("fichier").click())
document.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => { fermerTiroir(); ALLER[b.dataset.nav]() }))

// les arnaques courantes
const CATALOGUE = [
    ["Le faux agent", "Il se dit agent MTN ou Moov et te demande un code reçu par SMS.", 0],
    ["L'argent « envoyé par erreur »", "On te demande de renvoyer une somme qui n'est jamais arrivée.", 1],
    ["Le prêt rapide", "Un crédit sans garantie… à condition de payer des frais d'abord.", 2],
    ["Le faux gain", "Tu aurais gagné à un tirage : il faut payer pour retirer.", 3],
    ["Le compte « bloqué »", "Un lien pour « réactiver » ton compte, qui vole tes accès.", 4],
    ["Le faux SMS de dépôt", "Un message imite un vrai dépôt, mais vient d'un numéro ordinaire.", 5],
    ["Le faux emploi", "Un travail ou des « missions » en ligne… à condition de payer d'abord.", 6],
    ["L'argent qui double", "Crypto, trading, tontine en ligne : un gain garanti qui n'arrive jamais.", 7],
    ["Le faux proche", "« C'est moi, j'ai changé de numéro » : et il te demande de l'argent en urgence.", 8],
    ["Le faux colis", "Des frais de douane ou de livraison à payer, ou un article payé d'avance qui n'arrive pas.", 9],
    ["Le chantage", "Un faux amoureux qui demande de l'argent, ou des menaces de publier tes photos.", 10],
]
for (const [titre, desc, i] of CATALOGUE) {
    const b = el("button")
    b.type = "button"
    b.innerHTML = `<b>${echapper(titre)}</b><span>${echapper(desc)}</span><em>Voir KORA l'analyser</em>`
    b.addEventListener("click", async () => { fermerFeuille($("voile-arnaques")); await pret; if (kora) analyserMessage(EXEMPLES[i][1]) })
    $("catalogue").append(b)
}

// paramètres
// ---------------------------------------------------------------------------
// Le cerveau renforcé (lot 4, cerveau-fort.js) : proposé seulement s'il bat KORA-lite sur les vrais
// messages, téléchargé seulement si l'utilisateur appuie sur le bouton, et en Wi-Fi. S'il tarde, plante
// ou n'est pas là, KORA-lite répond seul.
// ---------------------------------------------------------------------------
let cerveau = null
const stockageDuCerveau = () => (stockageModele ? stockageCerveau() : null)
async function chargerLeCerveau() {
    const s = stockageDuCerveau()
    if (!s || !s.info("actuel")) return
    cerveau = await chargerCerveau({ stockage: s, journal: (t) => console.warn("KORA :", t) }).catch(() => null)
}
async function renfortPour(texte) {
    const p = await probasRenforcees(cerveau, texte)
    return p ? { probas: p, poids: cerveau.poids } : null
}
const mo = (octets) => `${Math.round(octets / 1e6)} Mo`
async function remplirCerveau() {
    const bloc = $("r-cerveau-bloc"), etatC = $("r-cerveau-etat"), bouton = $("r-cerveau")
    const s = stockageDuCerveau()
    if (!CERVEAU_FORT_EN_LIGNE || !s) { bloc.hidden = true; return }
    bloc.hidden = false
    if (cerveau) {
        etatC.textContent = `Installé (version ${cerveau.version}). Il lit tes messages dans le téléphone, sans internet. S'il tarde, KORA-lite répond seul.`
        bouton.textContent = `Retirer le cerveau renforcé (libère ${mo(cerveau.taille)})`
        bouton.dataset.action = "retirer"
        bouton.hidden = false
        return
    }
    bouton.hidden = true
    if (navigator.onLine === false) { etatC.textContent = "Un modèle plus précis est disponible avec internet (en Wi-Fi)."; return }
    etatC.textContent = "Je regarde s'il est disponible…"
    try {
        const info = await consulterCerveau({ adresse: CERVEAU_FORT_EN_LIGNE, categories: kora?.m.categories })
        const m = info.mesures?.vrais_messages
        const gain = m?.eleve_int8 && m?.kora_lite ? ` Sur de vrais messages d'arnaque, il les sépare mieux des vrais messages (score ${m.eleve_int8.auc.toFixed(2)} contre ${m.kora_lite.auc.toFixed(2)} pour KORA-lite).` : ""
        etatC.textContent = `Un modèle plus précis, qui tourne dans le téléphone, sans internet une fois téléchargé.${gain} À télécharger une fois, en Wi-Fi.`
        bouton.textContent = `Télécharger (${mo(info.taille)}, en Wi-Fi)`
        bouton.dataset.action = "installer"
        bouton.hidden = false
    } catch (_) {
        etatC.textContent = "Le cerveau renforcé n'est pas disponible pour le moment. KORA-lite fonctionne normalement."
    }
}
$("r-cerveau").addEventListener("click", async (e) => {
    const bouton = e.currentTarget, etatC = $("r-cerveau-etat"), s = stockageDuCerveau()
    if (!s) return
    if (bouton.dataset.action === "retirer") {
        await retirerCerveau({ stockage: s })
        cerveau = null
        toast("Cerveau renforcé retiré : KORA-lite analyse seul")
        return remplirCerveau()
    }
    bouton.disabled = true
    const etat = await installerCerveau({ adresse: CERVEAU_FORT_EN_LIGNE, accord: true, stockage: s, categories: kora?.m.categories, seuils: kora?.m.seuils,
        progression: (fait, total) => { etatC.textContent = `Téléchargement… ${Math.round((100 * fait) / total)} % (${mo(fait)} sur ${mo(total)})` } })
    bouton.disabled = false
    if (etat === "installe" || etat === "deja") {
        await chargerLeCerveau()
        toast(cerveau ? "Cerveau renforcé prêt" : "Le cerveau renforcé n'a pas démarré : KORA-lite continue seul")
    } else if (etat === "pas-wifi") toast("Connecte-toi au Wi-Fi pour le télécharger")
    else { console.warn("KORA : cerveau renforcé", etat); toast("Le téléchargement n'a pas abouti : KORA-lite continue seul") }
    remplirCerveau()
})

// ---------------------------------------------------------------------------
// Le choix du modèle, dans la barre de saisie (puce « KORA-lite ») : KORA-lite est toujours là ;
// les grands modèles (Claude, Gemini, GPT) s'affichent avec leur état (en ligne, ou avec internet).
// Un modèle choisi mais indisponible (hors connexion) laisse KORA-lite répondre seul.
// ---------------------------------------------------------------------------
const MODELES = [
    // l'offre GT5 (site claude/site-gt5, page Pass) : KORA.lite gratuit, Pass Pro, Pass Premium
    { id: "lite", nom: "KORA.lite", desc: "Anti-arnaque, dans ton téléphone, même sans internet", offre: "Gratuit" },
    { id: DEBIT_REDUIT.id, nom: "Débit réduit", desc: "Modèle léger gratuit quand ton pass est fini, en usage raisonnable", externe: "Anthropic", offre: "Gratuit", debit: true },
    { id: "claude-opus-5-5", nom: "Claude Opus 5.5", desc: "Anthropic : cours, exposés, mails, code", externe: "Anthropic", offre: "Pass Pro" },
    { id: "gemini-4-argon", nom: "Gemini 4 Argon", desc: "Google : cours, exposés, mails, code", externe: "Google", offre: "Pass Pro" },
    { id: "claude-fable-5-2", nom: "Claude Fable 5.2", desc: "Anthropic : gros travaux, raisonnements longs", externe: "Anthropic", offre: "Pass Premium" },
    { id: "gpt-6.3-astra", nom: "GPT-6.3 Astra", desc: "OpenAI : gros travaux, raisonnements longs", externe: "OpenAI", offre: "Pass Premium" },
].filter((m) => !m.externe || MODELES_EXTERNES_EN_LIGNE)
// le grand modèle choisi dans la barre de saisie, joignable ou pas
const modeleChoisi = () => MODELES.find((x) => x.id === reglages.modele && x.externe) || null
// avec Supabase, les grands modèles passent par lui (pas par le Space) : il suffit d'être connecté à internet
const grandsModelesJoignables = () => (reserveGT5.demo ? serviceDispo() : connecte)
const modeleExterne = () => {
    const m = modeleChoisi()
    return m && grandsModelesJoignables() ? m : null
}
function etatModele(id) {
    if (id === "lite") return { dispo: true }
    const m = MODELES.find((x) => x.id === id && x.externe)
    if (m) {
        if (!grandsModelesJoignables()) return { dispo: false, note: "Avec internet" }
        if (m.debit) return { dispo: true, note: `${soldeGT5.debitRestant} gratuits aujourd'hui` }
        const n = soldeGT5.parModele[id] || 0
        return { dispo: true, note: n ? `${n} restant${n > 1 ? "s" : ""}` : "Sans pass", sansPass: !n }
    }
    return { dispo: false }
}
const modeleActif = () => (etatModele(reglages.modele).dispo ? reglages.modele : "lite")
function majPuceModele() {
    const m = MODELES.find((x) => x.id === modeleActif()) || MODELES[0]
    // le solde reste toujours visible à côté du modèle (transparence : pas de mauvaise surprise)
    const n = m.externe ? (m.debit ? soldeGT5.debitRestant : soldeGT5.parModele[m.id] || 0) : null
    $("modele-nom").textContent = n === null ? m.nom : `${m.nom} · ${n}`
    $("modele-puce").title = `Modèle : ${m.nom}. Toucher pour en choisir un autre.`
}
function remplirMenuModeles() {
    const menu = $("menu-modeles")
    menu.replaceChildren()
    const actif = modeleActif()
    for (const m of MODELES) {
        if (m.debit && !soldeGT5.aDejaEuUnPass) continue // le débit réduit vient après un premier pass
        if (m.offre !== MODELES[MODELES.indexOf(m) - 1]?.offre) {
            const t = el("p", "modele-rubrique")
            t.textContent = m.offre
            menu.append(t)
        }
        const e = etatModele(m.id)
        const b = el("button", "modele-choix")
        b.type = "button"
        b.setAttribute("role", "menuitemradio")
        b.setAttribute("aria-checked", String(m.id === actif))
        b.dataset.modele = m.id
        if (!e.dispo && !e.action) b.setAttribute("aria-disabled", "true")
        b.innerHTML = `<span><b>${echapper(m.nom)}</b><small>${echapper(m.desc)}</small></span>${e.note ? `<em>${echapper(e.note)}</em>` : ""}<i aria-hidden="true">✓</i>`
        menu.append(b)
    }
    // réponse longue (2 messages) et achat d'un pass
    const longue = el("button", "modele-choix modele-option")
    longue.type = "button"
    longue.setAttribute("role", "menuitemcheckbox")
    longue.setAttribute("aria-checked", String(!!reglages.longue))
    longue.dataset.action = "longue"
    longue.innerHTML = `<span><b>Réponse longue</b><small>Pour le code ou un long document : compte pour 2 messages</small></span><em>${reglages.longue ? "Oui" : "Non"}</em><i aria-hidden="true">✓</i>`
    const acheter = el("button", "modele-choix modele-option")
    acheter.type = "button"
    acheter.setAttribute("role", "menuitem")
    acheter.dataset.action = "forfaits"
    acheter.innerHTML = `<span><b>Forfaits IA</b><small>Mon solde, acheter un pass dès 100 F en Mobile Money</small></span>`
    const options = el("p", "modele-rubrique")
    options.textContent = "Options"
    menu.append(options, longue, acheter)
}
function ouvrirMenuModeles() {
    remplirMenuModeles()
    $("menu-modeles").hidden = false
    $("modele-puce").setAttribute("aria-expanded", "true")
    $("menu-modeles").querySelector('[aria-checked="true"]')?.focus()
}
function fermerMenuModeles(rendreFocus = false) {
    if ($("menu-modeles").hidden) return
    $("menu-modeles").hidden = true
    $("modele-puce").setAttribute("aria-expanded", "false")
    if (rendreFocus) $("modele-puce").focus()
}
$("modele-puce").addEventListener("click", () => ($("menu-modeles").hidden ? ouvrirMenuModeles() : fermerMenuModeles()))
$("menu-modeles").addEventListener("click", (ev) => {
    const b = ev.target.closest(".modele-choix")
    if (!b) return
    if (b.dataset.action === "longue") {
        reglages.longue = !reglages.longue
        sauverReglages()
        remplirMenuModeles()
        $("menu-modeles").querySelector('[data-action="longue"]')?.focus()
        return toast(reglages.longue ? "Réponse longue : chaque demande compte pour 2 messages" : "Réponse normale : 1 message par demande")
    }
    if (b.dataset.action === "forfaits") { fermerMenuModeles(); return ouvrirForfaits() }
    const id = b.dataset.modele, e = etatModele(id), m = MODELES.find((x) => x.id === id)
    if (!e.dispo) {
        return toast(e.note === "Avec internet" ? `${m.nom} a besoin d'internet. KORA-lite continue sans.` : `${m.nom} arrive bientôt. KORA-lite fonctionne normalement.`)
    }
    reglages.modele = id
    sauverReglages()
    majPuceModele()
    fermerMenuModeles(true)
    // un grand modèle reçoit tes questions : on le dit clairement (le verdict reste dans le téléphone)
    if (e.sansPass) { toast(`${m.nom} demande un pass ${FAMILLES[MODELES_PASS[id].famille].nom}`); return ouvrirForfaits(MODELES_PASS[id].famille) }
    if (m.externe) toast(`${m.nom} te répond. Tes messages lui sont envoyés (${m.externe}). Pour vérifier un message, KORA.lite reste dans ton téléphone.`)
    else toast(`${m.nom} : ${m.desc.charAt(0).toLowerCase()}${m.desc.slice(1)}`)
})
$("menu-modeles").addEventListener("keydown", (ev) => {
    const choix = [...$("menu-modeles").querySelectorAll(".modele-choix")]
    const i = choix.indexOf(document.activeElement)
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault()
        choix[(i + (ev.key === "ArrowDown" ? 1 : choix.length - 1)) % choix.length]?.focus()
    } else if (ev.key === "Escape") { ev.stopPropagation(); fermerMenuModeles(true) }
    else if (ev.key === "Tab") fermerMenuModeles()
})
document.addEventListener("pointerdown", (ev) => {
    if (!ev.target.closest("#menu-modeles, #modele-puce")) fermerMenuModeles()
})
addEventListener("online", majPuceModele)
addEventListener("offline", majPuceModele)
majPuceModele()


// ---------------------------------------------------------------------------
// Forfaits IA de GT5 : « les forfaits Internet, mais pour l'IA » (web/forfaits.js).
// MAQUETTE : les pass sont gardés dans le téléphone ; ils passeront dans une base Supabase, côté serveur.
// ---------------------------------------------------------------------------
async function majSolde() {
    soldeGT5 = await reserveGT5.etat()
    majPuceModele()
    if (!$("voile-forfaits").hidden) afficherSolde()
}
const quand = (t) => new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).replace(":", " h ")
const nomPass = (p) => `Pass ${FAMILLES[p.famille].nom} ${francs(p.prix)}`
function restantPass(p) {
    // le serveur donne « restant » ; un pass venu directement de la maquette n'a que ses quotas
    const r = p.restant || Object.fromEntries(Object.entries(p.quotas || {}).map(([q, n]) => [q, Math.floor((1 - p.utilise) * n + 1e-6)]))
    return p.famille === "pro" ? `${r.opus || 0} messages Opus 5.5 ou ${r.gemini || 0} messages Gemini 4 Argon` : `${r.premium || 0} messages Premium`
}

// Pas assez de messages : on le dit et on laisse choisir (jamais de bascule cachée vers un autre modèle)
function proposerPass(corps, m, n, question) {
    const famille = MODELES_PASS[m.id]?.famille
    let texte, choix
    if (m.debit) {
        texte = "Tu as utilisé tous tes messages gratuits en débit réduit pour aujourd'hui. Ils reviennent demain, ou tu peux prendre un pass."
        choix = [["Voir les pass", "pass"], ["Revenir à KORA.lite", "lite"]]
    } else if (n > 0 && reglages.longue) {
        texte = `Il te reste ${n} message ${m.nom}, et une réponse longue en compte 2.`
        choix = [["Envoyer en réponse normale", "normale"], ["Voir les pass", "pass"]]
    } else {
        const fini = soldeGT5.aDejaEuUnPass
        texte = fini
            ? `Tu n'as plus de messages ${m.nom}. Tu peux prendre un pass ${FAMILLES[famille].nom}, ou continuer gratuitement en débit réduit (un modèle plus léger).`
            : `Pour discuter avec ${m.nom}, il te faut un pass ${FAMILLES[famille].nom}, dès 100 F en Mobile Money. KORA.lite, lui, reste gratuit.`
        choix = [["Voir les pass", "pass"], ...(fini && soldeGT5.debitRestant > 0 ? [["Débit réduit gratuit", "debit"]] : []), ["Revenir à KORA.lite", "lite"]]
    }
    dire(corps, texte, { traduire: false })
    puces(corps, choix, (v) => {
        if (v === "pass") return ouvrirForfaits(famille)
        if (v === "normale") { reglages.longue = false; sauverReglages(); return converser(question) }
        reglages.modele = v === "debit" ? DEBIT_REDUIT.id : "lite"
        sauverReglages()
        majPuceModele()
        if (v === "debit") { toast("Débit réduit : un modèle léger, gratuit, en usage raisonnable"); return converser(question) }
        toast("KORA.lite : la vérification des messages, gratuite, dans ton téléphone")
    })
}

// Après une réponse complète : on décompte, puis les alertes à 50 %, 80 % et 100 %
async function decompter(corps, m, cout) {
    const r = await reserveGT5.consommer(m.id, cout)
    await majSolde()
    if (!reserveGT5.demo) majNotifs() // les alertes du serveur, même si le direct (Realtime) est coupé
    if (!r.alerte) return
    const { seuil, pass } = r.alerte
    const texte = seuil >= 1
        ? `Ton ${nomPass(pass)} est épuisé. Tu peux en reprendre un quand tu veux, ou continuer en débit réduit gratuit.`
        : `Tu as utilisé ${Math.round(seuil * 100)} % de ton ${nomPass(pass)}. Il te reste ${restantPass(pass)}, jusqu'au ${quand(pass.expire)}.`
    setTimeout(() => dire(corps, texte, { classe: "doux", traduire: false }), 300)
}

// Règle 2 de la grille : 20 messages au plus par conversation, puis on repart d'un résumé
const MAX_MESSAGES_CONVERSATION = 20
async function resumerSiBesoin(corps) {
    if (historique.filter((x) => x.role === "user").length < MAX_MESSAGES_CONVERSATION) return
    let resume = ""
    try {
        resume = reserveGT5.demo
            ? String((await appelerService("/resumer", { historique: JSON.stringify(historique) }, DELAI_ASSISTANT)).data[0] ?? "").trim()
            : await reserveGT5.resumer(historique)
    } catch (_) { /* on garde la fin */ }
    historique = resume
        ? [{ role: "user", content: `Résumé de notre conversation précédente : ${resume}` }, { role: "assistant", content: "Compris, je continue à partir de ce résumé." }]
        : historique.slice(-6)
    dire(corps, "Cette conversation a atteint 20 messages : je repars d'un résumé. Les détails anciens peuvent se perdre.", { classe: "doux", traduire: false })
}

// --- la feuille « Forfaits IA » : le parcours d'achat de MTN et Moov ---
// 2 le pass · 3 le compte puis « pour qui ? » · 4 le paiement (attente, échec, délai) · 5 la confirmation
const achat = { etape: 2, famille: "pro", categorie: "jour", passId: null, pass: null, pour: "moi", proche: "",
    ecran: null, tel: "", achatId: null, url: null, limite: 0, erreur: "", suivi: 0 }
let compteGT5 = { connecte: false }
// le paiement est-il ouvert ? Démo : oui (rien n'est débité). Vrai paiement : seulement avec Supabase.
const paiementOuvert = () => (reserveGT5.demo ? GT5_PAIEMENT_DEMO : true)

async function majCompte() {
    compteGT5 = await reserveGT5.compte().catch(() => ({ connecte: false }))
    const z = $("gt5-compte")
    z.hidden = !compteGT5.connecte
    if (!compteGT5.connecte) return
    const t = el("span")
    t.textContent = `Connecté : ${afficherTelephone(compteGT5.telephone)}`
    const sortir = boutonGT5("Se déconnecter", "gt5-lien", async () => {
        arreterSuivi()
        await reserveGT5.deconnecter()
        await Promise.all([majCompte(), majSolde(), majNotifs()])
        if (achat.etape > 2) Object.assign(achat, { etape: 3, ecran: null, erreur: "" })
        afficherAchat()
    })
    z.replaceChildren(t, sortir)
}
function ouvrirForfaits(famille) {
    arreterSuivi()
    Object.assign(achat, { etape: 2, passId: null, pass: null, pour: "moi", ecran: null, achatId: null, url: null, erreur: "" })
    if (famille) achat.famille = famille
    $("gt5-demo").hidden = !reserveGT5.demo || !GT5_PAIEMENT_DEMO
    Promise.all([majSolde(), majCompte()]).then(() => { afficherSolde(); afficherAchat() })
    ouvrirFeuille($("voile-forfaits"))
}
function afficherSolde() {
    const zone = $("gt5-solde")
    zone.replaceChildren()
    if (!soldeGT5.passes.length) {
        const p = el("p", "gt5-vide")
        p.textContent = soldeGT5.aDejaEuUnPass
            ? `Aucun pass actif. Débit réduit : ${soldeGT5.debitRestant} messages gratuits aujourd'hui. KORA.lite reste gratuit.`
            : "Aucun pass actif. KORA.lite, la vérification des messages, reste gratuit."
        return zone.append(p)
    }
    for (const p of soldeGT5.passes) {
        const c = el("div", "gt5-pass")
        c.innerHTML = `<b>${echapper(nomPass(p))}</b><span>Il te reste ${echapper(restantPass(p))}</span>
            <div class="gt5-jauge" role="progressbar" aria-label="Utilisé" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p.utilise * 100)}"><i style="width:${Math.round(p.utilise * 100)}%"></i></div>
            <small>Valable jusqu'au ${echapper(quand(p.expire))}</small>`
        zone.append(c)
    }
}
function boutonGT5(texte, classe, action) {
    const b = el("button", classe)
    b.type = "button"
    b.textContent = texte
    b.addEventListener("click", action)
    return b
}
// un petit formulaire : une étiquette, un champ, un message d'erreur, un bouton
function formulaireGT5({ etiquette, prefixe, attributs, valeur = "", bouton, envoyer }) {
    const f = el("form", "gt5-form")
    const id = `gt5-champ-${attributs.name}`
    const lab = el("label", "gt5-etiquette")
    lab.htmlFor = id
    lab.textContent = etiquette
    const ligne = el("div", "gt5-champ")
    if (prefixe) { const s = el("span"); s.textContent = prefixe; ligne.append(s) }
    const input = el("input")
    Object.assign(input, { id, value: valeur, required: true, ...attributs })
    ligne.append(input)
    const err = el("p", "gt5-erreur")
    err.setAttribute("role", "alert")
    err.textContent = achat.erreur
    err.hidden = !achat.erreur
    const ok = el("button", "gt5-payer")
    ok.type = "submit"
    ok.textContent = bouton
    f.append(lab, ligne, err, ok)
    f.addEventListener("submit", async (e) => {
        e.preventDefault()
        ok.disabled = true
        achat.erreur = ""
        try { await envoyer(input.value) } catch (x) { achat.erreur = x.message || "Ça n'a pas marché. Réessaie." }
        afficherAchat()
    })
    setTimeout(() => input.focus({ preventScroll: true }), 50)
    return f
}

function afficherAchat() {
    const zone = $("gt5-achat")
    zone.replaceChildren()
    const etape = el("p", "gt5-etape")
    etape.textContent = `Étape ${achat.etape} sur 5`
    zone.append(etape)
    const titre = (t) => { const h = el("h3"); h.textContent = t; zone.append(h) }
    const texte = (t, classe = "gt5-sous") => { const p = el("p", classe); p.textContent = t; zone.append(p); return p }

    if (achat.etape === 2) { // la famille, la durée et le volume
        titre("Choisis ton pass")
        const familles = el("div", "gt5-onglets")
        familles.setAttribute("role", "tablist")
        for (const [id, f] of Object.entries(FAMILLES)) {
            const b = boutonGT5(`${f.nom}`, "gt5-onglet", () => { achat.famille = id; afficherAchat() })
            b.setAttribute("role", "tab")
            b.setAttribute("aria-selected", String(achat.famille === id))
            b.title = f.modeles
            familles.append(b)
        }
        const sous = el("p", "gt5-sous")
        sous.textContent = FAMILLES[achat.famille].modeles
        const cats = el("div", "gt5-onglets gt5-cats")
        for (const [id, nom] of CATEGORIES) {
            const b = boutonGT5(nom, "gt5-onglet", () => { achat.categorie = id; afficherAchat() })
            b.setAttribute("aria-pressed", String(achat.categorie === id))
            cats.append(b)
        }
        const liste = el("div", "gt5-liste")
        for (const p of PASS.filter((x) => x.categorie === achat.categorie)) {
            const b = boutonGT5("", "gt5-offre", () => { Object.assign(achat, { passId: p.id, etape: 3, ecran: null, erreur: "" }); afficherAchat() })
            b.innerHTML = `<b>${francs(p.prix)}</b><span>${echapper(contenu(p, achat.famille))}</span><small>Valable ${duree(p.heures)} · débit réduit gratuit ensuite</small><em>Choisir</em>`
            liste.append(b)
        }
        zone.append(familles, sous, cats, liste)
        return
    }
    const p = PASS.find((x) => x.id === achat.passId)
    const recap = el("div", "gt5-recap")
    const pour = achat.etape >= 4 ? `<small>Pour : ${achat.pour === "proche" ? echapper(afficherTelephone(achat.proche)) : "moi"}</small>` : ""
    recap.innerHTML = `<b>Pass ${FAMILLES[achat.famille].nom} ${francs(p.prix)}</b><span>${echapper(contenu(p, achat.famille))}</span><small>Valable ${duree(p.heures)}</small>${pour}`
    const retour = (vers = achat.etape - 1) => boutonGT5("Retour", "gt5-lien", () => { Object.assign(achat, { etape: vers, ecran: null, erreur: "" }); afficherAchat() })

    if (achat.etape === 3 && !compteGT5.connecte) { // le compte : le pass est lié au numéro
        if (achat.ecran !== "code") {
            titre("Ton numéro Mobile Money")
            texte("Ton pass est lié à ton numéro : tu le retrouves même si tu changes de téléphone. Tu vas recevoir un code par SMS pour confirmer.")
            zone.append(formulaireGT5({
                etiquette: "Numéro de téléphone", prefixe: "+229", valeur: achat.tel.replace(/^\+229/, ""),
                attributs: { name: "tel", type: "tel", inputMode: "numeric", autocomplete: "tel-national", placeholder: "01 97 00 00 00", maxLength: 14 },
                bouton: "Recevoir le code",
                envoyer: async (v) => {
                    const tel = normaliserTelephone(v)
                    if (!tel) throw new Error("Ce numéro n'est pas valide : 10 chiffres, il commence par 01.")
                    await reserveGT5.envoyerCode(tel)
                    Object.assign(achat, { tel, ecran: "code" })
                },
            }), retour())
            return
        }
        titre("Le code reçu par SMS")
        texte(`Envoyé au ${afficherTelephone(achat.tel)}. Ne le donne à personne : aucun agent GT5 ne te le demandera.`)
        if (reserveGT5.demo) texte(`Démo : aucun SMS n'est envoyé, le code est ${CODE_DEMO}.`, "gt5-astuce")
        zone.append(formulaireGT5({
            etiquette: "Code à 6 chiffres",
            attributs: { name: "code", type: "text", inputMode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxLength: 6, placeholder: "••••••" },
            bouton: "Valider",
            envoyer: async (v) => {
                await reserveGT5.verifierCode(achat.tel, v)
                achat.ecran = null
                await Promise.all([majCompte(), majSolde(), majNotifs()])
                brancherNotifs()
            },
        }))
        const liens = el("div", "gt5-liens")
        liens.append(
            boutonGT5("Changer de numéro", "gt5-lien", () => { Object.assign(achat, { ecran: null, erreur: "" }); afficherAchat() }),
            boutonGT5("Renvoyer le code", "gt5-lien", async () => { await reserveGT5.envoyerCode(achat.tel).catch(() => {}); toast("Code renvoyé") }))
        zone.append(liens)
        return
    }
    if (achat.etape === 3) { // le bénéficiaire
        titre("Pour qui ?")
        zone.append(recap)
        const moi = boutonGT5("", "gt5-offre gt5-choix", () => { Object.assign(achat, { pour: "moi", etape: 4, ecran: null, erreur: "" }); afficherAchat() })
        moi.innerHTML = `<span>Pour moi</span><small>${echapper(afficherTelephone(compteGT5.telephone))}</small>`
        const proche = boutonGT5("", "gt5-offre gt5-choix", () => { achat.pour = "proche"; achat.erreur = ""; afficherAchat() })
        proche.innerHTML = "<span>Pour un proche</span><small>Le pass arrive directement dans son appli KORA</small>"
        proche.setAttribute("aria-expanded", String(achat.pour === "proche"))
        zone.append(moi, proche)
        if (achat.pour === "proche") {
            zone.append(formulaireGT5({
                etiquette: "Numéro de ton proche", prefixe: "+229", valeur: achat.proche.replace(/^\+229/, ""),
                attributs: { name: "proche", type: "tel", inputMode: "numeric", autocomplete: "off", placeholder: "01 97 00 00 00", maxLength: 14 },
                bouton: "Continuer",
                envoyer: async (v) => {
                    const tel = normaliserTelephone(v)
                    if (!tel) throw new Error("Ce numéro n'est pas valide : 10 chiffres, il commence par 01.")
                    if (tel === compteGT5.telephone) throw new Error("C'est ton propre numéro : choisis « Pour moi ».")
                    Object.assign(achat, { proche: tel, etape: 4, ecran: null })
                },
            }))
            texte("Ton proche doit avoir KORA, connecté avec ce numéro. Les crédits ne se revendent pas et ne se remboursent pas.", "gt5-astuce")
        }
        zone.append(retour(2))
        return
    }
    if (achat.etape === 4 && achat.ecran === "attente") return ecranAttente(zone, p, titre, texte)
    if (achat.etape === 4 && achat.ecran === "echec") {
        const c = el("div", "gt5-alerte gt5-rouge")
        c.innerHTML = "<b>Le paiement n'a pas abouti</b><p>Rien n'a été débité. Ça arrive si le code PIN est refusé, si le solde Mobile Money ne suffit pas ou si la demande a été annulée.</p>"
        zone.append(recap, c,
            boutonGT5("Réessayer", "gt5-payer", () => { Object.assign(achat, { ecran: null, erreur: "" }); afficherAchat() }),
            boutonGT5("Choisir un autre pass", "gt5-lien", () => { Object.assign(achat, { etape: 2, ecran: null }); afficherAchat() }))
        return
    }
    if (achat.etape === 4 && achat.ecran === "delai") {
        const c = el("div", "gt5-alerte gt5-ambre")
        c.innerHTML = "<b>Pas de confirmation pour l'instant</b><p>Ton opérateur n'a pas confirmé le paiement dans les 10 minutes. Si ton compte a été débité, ton pass s'activera tout seul dès la confirmation, et tu recevras une notification. Sinon, rien n'est débité.</p>"
        zone.append(recap, c,
            boutonGT5("Réessayer", "gt5-payer", () => { Object.assign(achat, { ecran: null, erreur: "" }); afficherAchat() }),
            boutonGT5("Fermer", "gt5-lien", () => fermerFeuille($("voile-forfaits"))))
        return
    }
    if (achat.etape === 4) { // le paiement
        titre(`Payer ${francs(p.prix)} en Mobile Money`)
        zone.append(recap)
        if (!paiementOuvert()) {
            texte("Le paiement des pass n'est pas encore ouvert. Reviens bientôt !")
            zone.append(retour())
            return
        }
        texte(`Une demande de paiement de ${francs(p.prix)} va s'afficher sur ton téléphone. Valide-la avec ton code PIN, sur l'écran de ton opérateur. Ne tape jamais ton code PIN dans KORA ni dans aucune autre appli.`)
        if (achat.erreur) texte(achat.erreur, "gt5-erreur").setAttribute("role", "alert")
        const payer = boutonGT5(`Payer ${francs(p.prix)}`, "gt5-payer", async (ev) => {
            ev.currentTarget.disabled = true
            achat.erreur = ""
            try {
                const r = await reserveGT5.payer({ passId: p.id, famille: achat.famille, proche: achat.pour === "proche" ? achat.proche : null })
                Object.assign(achat, { achatId: r.achatId, url: r.url, limite: Date.now() + DELAI_PAIEMENT, ecran: "attente" })
                if (r.url) window.open(r.url, "_blank", "noopener")
                demarrerSuivi()
            } catch (x) { achat.erreur = x.message || "Le paiement n'a pas pu démarrer. Réessaie." }
            afficherAchat()
        })
        zone.append(payer, retour())
        return
    }
    // étape 5 : la confirmation, comme le SMS d'un opérateur
    titre(achat.pour === "proche" ? "C'est offert !" : "C'est fait !")
    const sms = el("div", "gt5-sms")
    sms.innerHTML = achat.pour === "proche"
        ? `<small>GT5</small><p>Tu as offert un Pass ${echapper(FAMILLES[achat.famille].nom)} ${francs(p.prix)} au ${echapper(afficherTelephone(achat.proche))}. Il le retrouve dans son appli KORA. Merci !</p>`
        : `<small>GT5</small><p>Ton ${echapper(nomPass(achat.pass))} est actif : ${echapper(contenu(p, achat.famille))}, valables jusqu'au ${echapper(quand(achat.pass.expire))}. Merci !</p>`
    zone.append(sms)
    if (achat.pour === "proche") return zone.append(boutonGT5("Fermer", "gt5-payer", () => fermerFeuille($("voile-forfaits"))))
    const premier = MODELES.find((m) => MODELES_PASS[m.id]?.famille === achat.famille)
    if (!premier) return
    zone.append(boutonGT5(`Discuter avec ${premier.nom}`, "gt5-payer", () => {
        reglages.modele = premier.id
        sauverReglages()
        majPuceModele()
        fermerFeuille($("voile-forfaits"))
        saisie.focus()
    }))
}

// étape 4 : on attend la réponse de l'opérateur (la notification de Chariow arrive au serveur)
const minutes = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` }
function ecranAttente(zone, p, titre, texte) {
    const tel = el("div", "gt5-attente")
    tel.innerHTML = `<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>`
    zone.append(tel)
    titre("Valide le paiement sur ton téléphone")
    texte(`Une demande de ${francs(p.prix)} s'affiche sur l'écran de ton opérateur (MTN ou Moov). Tape ton code PIN là-bas, jamais dans KORA.`)
    const m = texte("", "gt5-minuteur")
    m.id = "gt5-minuteur"
    m.setAttribute("aria-live", "off")
    m.textContent = `Temps restant : ${minutes(achat.limite - Date.now())}`
    if (achat.url) {
        const a = el("a", "gt5-payer")
        Object.assign(a, { href: achat.url, target: "_blank", rel: "noopener", textContent: "Ouvrir la page de paiement" })
        zone.append(a)
    }
    if (reserveGT5.demo) { // la maquette : on choisit ce que répondrait l'opérateur
        const simu = el("div", "gt5-simu")
        const t = el("p")
        t.textContent = "Démo : choisis la réponse de l'opérateur"
        simu.append(t)
        for (const [nom, issue] of [["Paiement validé", "paye"], ["Paiement refusé", "echoue"], ["Pas de réponse", "delai"]]) {
            simu.append(boutonGT5(nom, "gt5-onglet", async () => { await reserveGT5.simuler(achat.achatId, issue); verifierAchat() }))
        }
        zone.append(simu)
    }
    const aide = el("details", "gt5-aide")
    aide.innerHTML = "<summary>Je n'ai rien reçu</summary><p>Vérifie que ton téléphone a du réseau et que ton solde Mobile Money suffit. La demande peut mettre une minute à arriver. Tu peux aussi annuler et réessayer : rien n'est débité tant que tu n'as pas tapé ton code PIN.</p>"
    zone.append(aide, boutonGT5("Annuler", "gt5-lien", () => { arreterSuivi(); Object.assign(achat, { ecran: null }); afficherAchat() }))
}
function arreterSuivi() { clearInterval(achat.suivi); achat.suivi = 0 }
function demarrerSuivi() {
    arreterSuivi()
    let tic = 0
    achat.suivi = setInterval(() => {
        if ($("voile-forfaits").hidden) return arreterSuivi() // la notification prendra le relais
        const m = $("gt5-minuteur")
        if (m) m.textContent = `Temps restant : ${minutes(achat.limite - Date.now())}`
        if (++tic % 3 === 0) verifierAchat()
    }, 1000)
}
async function verifierAchat() {
    if (achat.etape !== 4 || achat.ecran !== "attente" || !achat.achatId) return
    const st = await reserveGT5.statutAchat(achat.achatId).catch(() => null)
    if (!st || achat.ecran !== "attente") return
    if (st.statut === "paye") {
        arreterSuivi()
        Object.assign(achat, { etape: 5, ecran: null, pass: st.pass })
        await Promise.all([majSolde(), majNotifs()])
    } else if (st.statut === "echoue") { arreterSuivi(); achat.ecran = "echec"; majNotifs() }
    else if (st.statut === "expire" || (st.statut === "en_attente" && Date.now() > (st.limite || achat.limite))) { arreterSuivi(); achat.ecran = "delai" }
    else return
    afficherAchat()
}

// --- les notifications (le « SMS » de l'opérateur, les alertes) : la cloche de l'en-tête ---
let notifsGT5 = []
let desabonnerNotifs = null
async function majNotifs() {
    notifsGT5 = await reserveGT5.notifications().catch(() => [])
    const nonLues = notifsGT5.filter((n) => !n.lu).length
    const btn = $("notifs-btn"), pastille = $("notifs-pastille")
    btn.hidden = !notifsGT5.length
    pastille.hidden = !nonLues
    pastille.textContent = nonLues > 9 ? "9+" : String(nonLues)
    btn.setAttribute("aria-label", nonLues ? `Notifications, ${nonLues} non lue${nonLues > 1 ? "s" : ""}` : "Notifications")
}
const TON_NOTIF = { pass_actif: "vert", pass_offert: "vert", paiement_echoue: "rouge", pass_epuise: "rouge", alerte_80: "ambre", alerte_50: "ambre", expire_bientot: "ambre" }
function ouvrirNotifs() {
    const liste = $("notifs-liste")
    liste.replaceChildren()
    for (const n of notifsGT5) {
        const li = el("li", `notif notif-${TON_NOTIF[n.type] || "neutre"}`)
        if (!n.lu) li.classList.add("non-lue")
        li.innerHTML = `<i aria-hidden="true"></i><div><p>${echapper(n.texte)}</p><small>${echapper(quand(n.cree))}</small></div>`
        liste.append(li)
    }
    $("notifs-vide").hidden = !!notifsGT5.length
    ouvrirFeuille($("voile-notifs"))
    reserveGT5.marquerLues().then(majNotifs)
}
function brancherNotifs() {
    desabonnerNotifs?.()
    desabonnerNotifs = reserveGT5.ecouter((n) => {
        majNotifs()
        majSolde()
        const surLEcran = achat.ecran === "attente" && /^(pass_actif|pass_offert|paiement_echoue)$/.test(n.type)
        if (surLEcran) return verifierAchat()
        // en démo, les alertes de décompte sont déjà dites dans la conversation
        if (reserveGT5.demo && /^(alerte_|pass_epuise)/.test(n.type)) return
        toast(n.texte)
    })
}
$("notifs-btn").addEventListener("click", ouvrirNotifs)

// la vraie réserve (Supabase) remplace la maquette dès qu'elle est configurée (config.js)
if (SUPABASE_URL && SUPABASE_CLE_PUBLIQUE && !GT5_PAIEMENT_DEMO) {
    creerReserveSupabase({ url: SUPABASE_URL, cle: SUPABASE_CLE_PUBLIQUE })
        .then((r) => { reserveGT5 = r; brancherNotifs(); majSolde(); majNotifs() })
        .catch(() => { /* hors ligne : la maquette reste, le paiement est fermé */ })
}
brancherNotifs()
majNotifs()
majSolde()

function remplirReglages() {
    remplirCerveau()
    document.querySelector(`input[name="r-langue"][value="${modeFon() ? "fon" : "fr"}"]`).checked = true
    $("r-grand").checked = reglages.grand
    $("r-calme").checked = reglages.calme
    $("r-voix").checked = reglages.voix
    $("r-prenom").value = reglages.prenom || ""
    $("r-histo").checked = reglages.histo
    if (estAppli) etatBulle().then((e) => { $("r-bulle").checked = e.active })
    $("r-effacer").textContent = "Effacer mes données"
    delete $("r-effacer").dataset.confirmer
}
document.querySelectorAll('input[name="r-langue"]').forEach((r) => r.addEventListener("change", () => {
    if (r.value === "fon" && !modeFon()) { activerFon(); toast("KORA te répond en fon") }
    if (r.value === "fr" && modeFon()) { langue = "fr"; majLangue(); toast("KORA te répond en français") }
}))
$("r-grand").addEventListener("change", (e) => { reglages.grand = e.target.checked; sauverReglages(); appliquerReglages(); toast(reglages.grand ? "Texte agrandi" : "Taille normale") })
$("r-calme").addEventListener("change", (e) => { reglages.calme = e.target.checked; sauverReglages(); appliquerReglages(); toast(reglages.calme ? "Animations réduites" : "Animations activées") })
// repris de Dan : KORA t'accueille par ton prénom (gardé sur le téléphone)
function majSalut() {
    const p = (reglages.prenom || "").trim()
    const h = new Date().getHours()
    $("salut").innerHTML = `${h >= 18 || h < 4 ? "Bonsoir" : "Bonjour"}${p ? `, <em>${echapper(p)}</em>` : ""} 👋`
}
$("r-prenom").addEventListener("change", (e) => {
    reglages.prenom = e.target.value.trim().slice(0, 24)
    sauverReglages()
    majSalut()
    toast(reglages.prenom ? `Enchanté, ${reglages.prenom} !` : "Prénom effacé")
})
$("nav-revoir").addEventListener("click", () => revoirOnboarding())
$("r-voix").addEventListener("change", (e) => {
    reglages.voix = e.target.checked
    sauverReglages()
    if (!reglages.voix) voix.arreter()
    toast(reglages.voix ? "KORA lit ses réponses à voix haute" : "KORA ne lit plus à voix haute")
})
$("r-histo").addEventListener("change", (e) => {
    reglages.histo = e.target.checked
    if (!reglages.histo) memoire(CLE_HISTO, "[]")
    sauverReglages(); appliquerReglages()
    toast(reglages.histo ? "Historique activé" : "Historique désactivé et effacé")
})
$("r-bulle").addEventListener("change", async (e) => {
    if (!e.target.checked) { await arreterBulle(); toast("Bulle arrêtée"); return }
    fermerFeuille($("voile-reglages"))
    e.target.checked = await activerBulle()
})
$("r-revoir").addEventListener("click", () => { fermerFeuille($("voile-reglages")); revoirOnboarding() })
$("r-effacer").addEventListener("click", (e) => {
    const b = e.currentTarget
    if (!b.dataset.confirmer) { b.dataset.confirmer = "1"; b.textContent = "Toucher encore pour confirmer"; return }
    memoire(CLE_HISTO, "[]")
    reserveGT5.effacer().then(majSolde)
    Object.assign(reglages, REGLAGES_DEFAUT)
    sauverReglages(); appliquerReglages(); remplirReglages()
    toast("Tes données sont effacées")
})

// le conseil du jour
const CONSEILS = [
    ["Aucun agent ne te demandera ton code.", "Ni MTN, ni Moov, ni Celtiis. Un code secret ne se donne jamais, même à quelqu'un qui connaît ton nom."],
    ["Vérifie ton solde, pas le SMS.", "Un faux SMS de dépôt peut imiter un vrai. Compose le code USSD de ton opérateur pour voir ton vrai solde."],
    ["Un vrai prêt ne demande pas de frais d'avance.", "Payer pour recevoir un crédit, c'est le signe d'une arnaque."],
    ["Les opérateurs écrivent sous leur nom.", "Un message officiel vient de « MobileMoney » ou « MoovMoney », pas d'un numéro ordinaire en 01."],
    ["L'urgence est un piège.", "« Vite », « tout de suite », « dernier délai » : l'escroc veut t'empêcher de réfléchir. Prends le temps de vérifier."],
    ["Un lien pour débloquer ton compte ? N'y va pas.", "Ton opérateur ne t'enverra jamais vers un site en .top ou .xyz pour réactiver ton compte."],
    ["Tu t'es fait avoir ? Agis vite.", "Appelle le service client officiel de ton opérateur pour bloquer la transaction, puis change ton code."],
]
{
    const jour = Math.floor(Date.now() / 86400000)
    const [titre, texte] = CONSEILS[jour % CONSEILS.length]
    $("conseil-jour").innerHTML = `<span class="ampoule" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z"/></svg></span><b>${echapper(titre)}</b><p>${echapper(texte)}</p><small>Le conseil de KORA</small>`
}
appliquerReglages()

/* ================= mises à jour de l'appli Android ================= */
// Au démarrage, KORA regarde la dernière version publiée sur GitHub. S'il y en a une plus récente :
// 1. il la télécharge tout seul, en Wi-Fi, par le gestionnaire de téléchargements d'Android (reprise
//    automatique après une coupure, continue même appli fermée) et vérifie son empreinte SHA-256 ;
// 2. il l'installe : sans rien demander quand Android le permet (Android 12+, une fois que KORA-lite a
//    fait une première mise à jour), au moment où l'on quitte l'appli ; sinon il propose « Installer »
//    et Android demande de confirmer. Sans Wi-Fi, « Mettre à jour » télécharge par les données mobiles.
// Plus de « Réessaie » : une coupure n'oblige jamais à recommencer, KORA reprend tout seul.
let majDispo = null       // la version proposée
let majPrete = null       // { silencieux } quand l'APK est téléchargée et saine
let majTelechargement = null
let majAttenteAutorisation = false
let majDerniereRecherche = 0
const TEXTE_ETAT_MAJ = {
    telechargement: (p) => p >= 0 ? `Téléchargement… ${p} %` : "Téléchargement…",
    "attente-reseau": () => "En attente du réseau… (ça reprendra tout seul)",
    "attente-wifi": () => "En attente du Wi-Fi…",
    verification: () => "Vérification…",
}
function afficherMaj(titre, texte, bouton) {
    $("maj-titre").textContent = titre
    $("maj-texte").textContent = texte
    $("maj-installer").disabled = false
    $("maj-installer").textContent = bouton
    $("maj").hidden = false
}
function majEstPrete(etat) {
    majPrete = { silencieux: !!etat?.silencieux }
    if (majPrete.silencieux) {
        // rien à faire pour l'utilisateur : l'installation se fera quand il quittera l'appli
        $("r-maj-etat").textContent = `La version ${majDispo.nouvelle} est prête : elle s'installera toute seule quand tu quitteras KORA-lite.`
        $("maj").hidden = true
    } else {
        $("r-maj-etat").textContent = `La version ${majDispo.nouvelle} est téléchargée.`
        afficherMaj(`KORA-lite ${majDispo.nouvelle} est prête`, `Déjà téléchargée. Touche « Installer », puis confirme sur l'écran d'Android. Ton historique et tes réglages sont gardés.`, "Installer")
    }
}
async function telechargerMaj({ auto, surProgres }) {
    if (!majTelechargement) {
        majTelechargement = telechargerMiseAJour(majDispo, { auto, surProgres }).finally(() => { majTelechargement = null })
        return majTelechargement
    }
    const r = await majTelechargement.catch(() => null) // un téléchargement tourne déjà : on attend sa fin
    return auto || r?.pret ? r : telechargerMaj({ auto, surProgres })
}
async function installerMaj() {
    const b = $("maj-installer")
    try {
        await installerMiseAJour(majDispo)
        if (!majPrete?.silencieux) { $("maj-texte").textContent = "Confirme « Mettre à jour » sur l'écran d'Android."; b.textContent = "Installer" }
    } catch (e) {
        if (e?.code === "AUTORISATION") { majAttenteAutorisation = true; $("maj-texte").textContent = e.message }
        else if (e?.code === "EMPREINTE" || e?.code === "PAS_PRET") { majPrete = null; b.textContent = "Mettre à jour"; toast(e.message) }
        else toast(e?.message || "L'installation n'a pas pu démarrer.")
    }
}
async function verifierMaj({ manuel = false } = {}) {
    if (!estAndroid) return
    const vu = Number(memoire("kora-maj-vu")) || 0
    if (!manuel && !majDispo && Date.now() - vu < 3 * 3600 * 1000) return // au plus toutes les 3 heures quand on est à jour
    if (!manuel && Date.now() - majDerniereRecherche < 10 * 60 * 1000) return // pas plus d'une recherche toutes les 10 minutes
    majDerniereRecherche = Date.now()
    if (!manuel && navigator.onLine === false) return // sans réseau, inutile de chercher
    if (manuel) $("r-maj-etat").textContent = "Recherche…"
    let m
    try {
        m = await chercherMiseAJour()
    } catch (_) {
        $("r-maj-etat").textContent = "Impossible de vérifier pour le moment (pas d'internet ?). KORA regardera à la prochaine ouverture."
        if (manuel) toast("Pas d'internet pour l'instant : KORA vérifiera tout seul plus tard.")
        return
    }
    if (!m) return
    if (m.aJour) {
        memoire("kora-maj-vu", String(Date.now()))
        majDispo = null; majPrete = null
        nettoyerMisesAJour() // l'APK de la version installée ne sert plus
        $("r-maj-etat").textContent = `Tu as la dernière version (${m.version}).`
        if (manuel) toast(`KORA-lite est à jour (version ${m.version})`)
        return
    }
    majDispo = m
    if (manuel) fermerFeuille($("voile-reglages"))
    try {
        const etat = await etatMiseAJour(m)
        if (etat.pret) return majEstPrete(etat)
        $("r-maj-etat").textContent = `Version ${m.nouvelle} disponible (tu as la ${m.version}).`
        const taille = m.taille ? ` (${Math.max(1, Math.round(m.taille / 1048576))} Mo)` : ""
        afficherMaj(`KORA-lite ${m.nouvelle} est disponible`, `Tu as la version ${m.version}. KORA la télécharge tout seul en Wi-Fi${taille}, ou touche « Mettre à jour » pour la télécharger maintenant. Ton historique et tes réglages sont gardés.`, "Mettre à jour")
        // en arrière-plan, en Wi-Fi seulement : rend la main tout de suite si le téléphone attend le Wi-Fi
        const r = await telechargerMaj({ auto: true, surProgres: ({ pourcent, etat: e }) => { if (e === "telechargement") $("r-maj-etat").textContent = `Version ${m.nouvelle} : ${TEXTE_ETAT_MAJ.telechargement(pourcent)}` } })
        if (r?.pret && majDispo === m) majEstPrete(r)
    } catch (_) { /* le bouton « Mettre à jour » reste là ; KORA réessaiera à la prochaine ouverture */ }
}
$("maj-tard").addEventListener("click", () => { $("maj").hidden = true })
$("maj-installer").addEventListener("click", async () => {
    if (!majDispo) return
    const b = $("maj-installer")
    b.disabled = true
    try {
        if (!majPrete) {
            b.textContent = "Téléchargement…"
            const r = await telechargerMaj({ auto: false, surProgres: ({ pourcent, etat }) => { b.textContent = (TEXTE_ETAT_MAJ[etat] || TEXTE_ETAT_MAJ.telechargement)(pourcent) } })
            if (!r?.pret) { b.textContent = "Mettre à jour"; return }
            majPrete = { silencieux: !!r.silencieux }
        }
        b.textContent = "Installation…"
        await installerMaj()
    } catch (e) {
        b.textContent = "Mettre à jour"
        $("maj-texte").textContent = e?.message || "Le téléchargement n'a pas abouti. KORA reprendra tout seul à la prochaine ouverture."
    } finally {
        b.disabled = false
    }
})
surInstallation?.((r) => {
    if (r.etat === "confirmation") return // Android affiche sa demande de confirmation
    if (r.etat === "annulee") { majPrete = majPrete && { silencieux: false }; if (majDispo) majEstPrete({ silencieux: false }) }
    else if (r.etat === "erreur") {
        majPrete = majPrete && { silencieux: false }
        if (majDispo) majEstPrete({ silencieux: false })
        if (r.message) console.warn("KORA : installation :", r.message)
    }
})
$("r-maj").addEventListener("click", () => verifierMaj({ manuel: true }))
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        // on quitte l'appli : c'est le bon moment pour une installation sans rien demander
        if (majPrete?.silencieux && majDispo) installerMiseAJour(majDispo).catch(() => { majPrete = { silencieux: false } })
        return
    }
    if (majAttenteAutorisation && majPrete) { majAttenteAutorisation = false; installerMaj(); return } // retour des réglages d'Android
    verifierMaj()
})
setTimeout(() => verifierMaj(), 4000) // après le démarrage, sans le ralentir

/* ================= à propos ================= */
function ouvrirApropos() { $("voile").hidden = false; $("fermer").focus() }
function fermerApropos() { $("voile").hidden = true }
$("fermer").addEventListener("click", () => { fermerApropos(); $("menu-btn").focus() })
$("voile").addEventListener("click", (e) => { if (e.target === $("voile")) fermerApropos() })
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("voile").hidden) fermerApropos() })
$("revoir").addEventListener("click", revoirOnboarding)

/* ================= application installable et hors ligne ================= */
if ("serviceWorker" in navigator && !estAppli) navigator.serviceWorker.register("sw.js").catch(() => {})
let invitation = null
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); invitation = e; $("installer").hidden = false })
$("installer").addEventListener("click", async () => {
    if (!invitation) return
    invitation.prompt()
    await invitation.userChoice
    invitation = null
    $("installer").hidden = true
})
