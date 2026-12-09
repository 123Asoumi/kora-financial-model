// Lot 5 : suivre un appel en français sans serveur (web/appel-natif.js), avec un faux plugin VoixKora
// qui imite la reconnaissance vocale d'Android (phrases successives, niveaux, panne du micro).
//
//   node tests/appel_natif.mjs      (lancé aussi par python -m pytest tests/)
import { ecouterAppelNatif } from "../web/appel-natif.js"

let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms))

/** Un faux plugin : comme le vrai, il cumule les phrases et envoie l'évènement « appel ». */
function fauxPlugin({ refuseDemarrage = false } = {}) {
    const p = { ecouteurs: [], cumul: "", partiel: "", demarre: false, appels: 0 }
    p.addListener = async (nom, f) => { const h = { nom, f, remove: () => { p.ecouteurs = p.ecouteurs.filter((x) => x !== h) } }; p.ecouteurs.push(h); return h }
    p.emettre = (e) => p.ecouteurs.filter((h) => h.nom === "appel").forEach((h) => h.f(e))
    p.demarrerEcouteAppel = async () => { p.appels++; if (refuseDemarrage) throw new Error("La reconnaissance vocale du téléphone n'est pas disponible."); p.demarre = true }
    p.finirEcouteAppel = async () => { p.demarre = false; const t = `${p.cumul} ${p.partiel}`.trim(); return { texte: t } }
    p.partielle = (t) => { p.partiel = t; p.emettre({ etat: "texte", texte: `${p.cumul} ${t}`.trim() }) }
    p.phrase = (t) => { p.cumul = `${p.cumul} ${t}`.trim(); p.partiel = ""; p.emettre({ etat: "texte", texte: p.cumul }) }
    return p
}

// 1. un appel normal : plusieurs phrases, la dernière coupée par la fin de l'appel
{
    const p = fauxPlugin()
    const vus = [], niveaux = []
    const e = await ecouterAppelNatif(p, { surTexte: (t) => vus.push(t), surNiveau: (n) => niveaux.push(n) })
    p.emettre({ etat: "niveau", niveau: 0.6 })
    p.phrase("bonjour je suis l'agent MTN")
    p.partielle("il y a une erreur")
    p.phrase("il y a une erreur sur votre compte")
    p.partielle("donnez-moi le code que")
    await e.arreter()
    const r = await e.fin
    verifier(r.texte === "bonjour je suis l'agent MTN il y a une erreur sur votre compte donnez-moi le code que", `texte cumulé, dernière phrase gardée : « ${r.texte} »`)
    verifier(vus.length === 4 && niveaux[0] === 0.6 && r.niveauMax >= 0.6, "texte et niveau suivis en direct")
    verifier(!p.demarre && p.ecouteurs.length === 0 && r.echec === "", "écoute arrêtée proprement")
}
// 2. le micro est coupé pendant l'appel : fin avec la raison et ce qui a déjà été entendu
{
    const p = fauxPlugin()
    const e = await ecouterAppelNatif(p)
    p.phrase("envoyez les frais de 5000 francs")
    p.emettre({ etat: "echec", texte: p.cumul, detail: "le téléphone coupe le micro pendant l'appel" })
    const r = await e.fin
    verifier(r.echec === "le téléphone coupe le micro pendant l'appel" && r.texte === "envoyez les frais de 5000 francs", "panne en route : raison et texte déjà entendu")
}
// 3. la reconnaissance ne démarre pas : erreur, rien ne reste branché (l'appli passe au service en ligne ou au récit)
{
    const p = fauxPlugin({ refuseDemarrage: true })
    let erreur = null
    try { await ecouterAppelNatif(p) } catch (e) { erreur = e }
    verifier(erreur && p.ecouteurs.length === 0, "démarrage impossible : erreur levée, aucun écouteur oublié")
}
// 4. durée maximale : l'écoute s'arrête toute seule
{
    const p = fauxPlugin()
    const e = await ecouterAppelNatif(p, { dureeMax: 50 })
    p.phrase("allô")
    await attendre(80)
    const r = await Promise.race([e.fin, attendre(500).then(() => null)])
    verifier(r && r.texte === "allô" && !p.demarre, "arrêt automatique à la durée maximale")
}
// 5. arrêter deux fois (bouton + fin d'appel détectée) : une seule fin
{
    const p = fauxPlugin()
    let fins = 0
    p.finirEcouteAppel = async () => { fins++; return { texte: "" } }
    const e = await ecouterAppelNatif(p)
    await Promise.all([e.arreter(), e.arreter()])
    verifier(fins === 1, "arrêter deux fois : une seule fin")
}

if (echecs) { console.error(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Suivre un appel sans serveur : tous les cas sont bons.")
