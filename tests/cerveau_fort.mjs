// Lot 4 : la logique du cerveau renforcé (web/cerveau-fort.js), chaque cas, sans navigateur ni réseau.
// Le vrai moteur (Transformers.js) est remplacé par un faux ; tests/cerveau_navigateur.mjs teste le vrai.
//
//   node tests/cerveau_fort.mjs      (lancé aussi par python -m pytest tests/)
import { installerCerveau, chargerCerveau, retirerCerveau, probasRenforcees, consulterCerveau, verifierManifeste, TAILLE_MAX } from "../web/cerveau-fort.js"
import { sha256 } from "../web/maj-modele.js"

const ADRESSE = "https://exemple.test/cerveau/"
const CAT = ["legitime", "demande_code", "faux_depot", "faux_gain", "compte_bloque"]
const SEUILS = { suspect: 0.5, arnaque: 0.7 }
const WIFI = { type: "wifi" }, DONNEES = { type: "cellular" }

const octets = (t) => new TextEncoder().encode(t)
async function paquet({ version = "1.0.0", adopte = true, changer = (m) => m, fichiers = { "onnx/model_quantized.onnx": "POIDS", "tokenizer.json": "{}", "config.json": "{}", "moteur/t.js": "JS", "moteur/o.mjs": "MJS", "moteur/o.wasm": "WASM" } } = {}) {
    const liste = []
    for (const [chemin, contenu] of Object.entries(fichiers)) liste.push({ chemin, taille: octets(contenu).byteLength, sha256: await sha256(octets(contenu)) })
    const m = changer({ nom: "KORA-eleve", version, format: 1, adopte, categories: CAT, moteur: { js: "moteur/t.js", mjs: "moteur/o.mjs", wasm: "moteur/o.wasm" }, fichiers: liste })
    return { m, fichiers }
}
function reseau({ m, fichiers }, alterer = {}) {
    const f = async (url) => {
        f.appels.push(String(url))
        const chemin = String(url).slice(ADRESSE.length)
        if (chemin === "cerveau.json") return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(m)) }
        const c = alterer[chemin] ?? fichiers[chemin]
        if (c === undefined) return { ok: false, status: 404 }
        return { ok: true, status: 200, arrayBuffer: async () => octets(c).buffer }
    }
    f.appels = []
    return f
}
function stockage() {
    const d = new Map(), infos = new Map()
    return {
        d, infos,
        async lire(k) { return d.get(k) ?? null }, async ecrire(k, v) { d.set(k, v) },
        async effacerTout(p = "") { for (const k of [...d.keys()]) if (k.startsWith(p)) d.delete(k) },
        info(k, v) { if (v === undefined) return infos.get(k) ?? null; if (v === null) infos.delete(k); else infos.set(k, v) },
    }
}
/** Faux moteur : vérifie qu'il lit bien les fichiers stockés ; « risques » donne la réponse aux phrases de l'autotest. */
const moteur = ({ arnaque = 0.95, normal = 0.05, panne = false } = {}) => async (m, lire) => {
    if (panne) throw new Error("WebAssembly indisponible")
    if (new TextDecoder().decode(await lire("onnx/model_quantized.onnx")) !== "POIDS") throw new Error("poids illisibles")
    return { probas: async (t) => { const r = /code/.test(t) ? arnaque : normal; return { legitime: 1 - r, demande_code: r, faux_depot: 0, faux_gain: 0, compte_bloque: 0 } } }
}
const base = (p, s, extra = {}) => ({ adresse: ADRESSE, accord: true, fetch: reseau(p), stockage: s, connexion: WIFI, categories: CAT, seuils: SEUILS, demarrer: moteur(), ...extra })

let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }

// 1. pas d'adresse, pas d'accord, pas de Wi-Fi : rien n'est demandé au réseau
{
    const p = await paquet(), s = stockage()
    const net = reseau(p)
    verifier(await installerCerveau({ ...base(p, s), adresse: "" }) === "indisponible", "sans adresse : indisponible")
    verifier(await installerCerveau({ ...base(p, s), accord: false, fetch: net }) === "pas-d-accord" && net.appels.length === 0, "sans l'accord de l'utilisateur : aucun téléchargement")
    verifier(await installerCerveau({ ...base(p, s), connexion: DONNEES, fetch: net }) === "pas-wifi" && net.appels.length === 0, "en données mobiles : pas de téléchargement")
    verifier(await installerCerveau({ ...base(p, s), connexion: { type: "wifi", saveData: true }, fetch: net }) === "pas-wifi", "économiseur de données : pas de téléchargement")
}
// 2. cas normal : installé, chargé au démarrage suivant, toutes les empreintes vérifiées
{
    const p = await paquet(), s = stockage()
    const e = await installerCerveau(base(p, s))
    verifier(e === "installe" && s.info("actuel") === "1.0.0", `Wi-Fi + accord : installé (${e})`)
    const c = await chargerCerveau({ stockage: s, demarrer: moteur() })
    verifier(c && c.version === "1.0.0" && (await c.probas("envoie le code")).demande_code > 0.9, "au démarrage suivant : le cerveau répond")
    verifier(await installerCerveau(base(p, s)) === "deja", "même version : rien à refaire")
}
// 3. refus : non adopté, mauvais format, catégories différentes, trop gros, chemin dangereux
for (const [quoi, opts, attendu] of [
    ["un cerveau non adopté (il ne bat pas KORA-lite)", { adopte: false }, "non adopté"],
    ["un format inconnu", { changer: (m) => ({ ...m, format: 2 }) }, "format 2"],
    ["d'autres catégories", { changer: (m) => ({ ...m, categories: [...CAT].reverse() }) }, "catégories"],
    ["plus de 80 Mo annoncés", { changer: (m) => ({ ...m, fichiers: [...m.fichiers, { chemin: "gros.bin", taille: TAILLE_MAX, sha256: "a".repeat(64) }] }) }, "taille"],
    ["un chemin qui sort du dossier", { changer: (m) => ({ ...m, fichiers: [{ ...m.fichiers[0], chemin: "../x" }] }) }, "fichier invalide"],
]) {
    const p = await paquet(opts), s = stockage()
    const e = await installerCerveau(base(p, s))
    verifier(e.startsWith("refuse") && e.includes(attendu) && s.d.size === 0, `${quoi} : refusé, rien stocké (${e})`)
}
// 4. fichier corrompu ou tronqué : refusé, rien gardé, l'ancien cerveau reste
{
    const p1 = await paquet(), s = stockage()
    await installerCerveau(base(p1, s))
    const p2 = await paquet({ version: "1.1.0" })
    let e = await installerCerveau({ ...base(p2, s), fetch: reseau(p2, { "onnx/model_quantized.onnx": "POIDZ" }) })
    verifier(e.includes("SHA-256") && s.info("actuel") === "1.0.0" && ![...s.d.keys()].some((k) => k.startsWith("v1.1.0/")), `fichier corrompu : refusé, l'ancien reste (${e})`)
    e = await installerCerveau({ ...base(p2, s), fetch: reseau(p2, { "tokenizer.json": "{" }) })
    verifier(e.includes("taille"), `fichier tronqué : refusé (${e})`)
    const p404 = { ...p2, fichiers: { ...p2.fichiers } }; delete p404.fichiers["moteur/o.wasm"]
    e = await installerCerveau({ ...base(p2, s), fetch: reseau(p404) })
    verifier(e.includes("404") && s.info("actuel") === "1.0.0", `fichier absent du serveur : refusé (${e})`)
    // une nouvelle version saine remplace l'ancienne et libère sa place
    e = await installerCerveau(base(p2, s))
    verifier(e === "installe" && s.info("actuel") === "1.1.0" && ![...s.d.keys()].some((k) => k.startsWith("v1.0.0/")), "nouvelle version saine : installée, l'ancienne effacée")
}
// 5. autotest raté ou moteur en panne : rien n'est gardé
{
    const p = await paquet(), s = stockage()
    let e = await installerCerveau({ ...base(p, s), demarrer: moteur({ arnaque: 0.6 }) })
    verifier(e === "refuse : autotest raté" && s.d.size === 0 && !s.info("actuel"), `ne reconnaît pas l'arnaque évidente : refusé (${e})`)
    e = await installerCerveau({ ...base(p, s), demarrer: moteur({ normal: 0.55 }) })
    verifier(e === "refuse : autotest raté", "alerte sur un message normal : refusé")
    e = await installerCerveau({ ...base(p, s), demarrer: moteur({ panne: true }) })
    verifier(e.includes("WebAssembly") && s.d.size === 0, `moteur impossible à démarrer : refusé (${e})`)
}
// 6. un cerveau installé qui ne démarre plus : oublié, retour à KORA-lite
{
    const p = await paquet(), s = stockage()
    await installerCerveau(base(p, s))
    const journal = []
    const c = await chargerCerveau({ stockage: s, demarrer: moteur({ panne: true }), journal: (t) => journal.push(t) })
    verifier(c === null && !s.info("actuel") && s.d.size === 0 && /KORA-lite/.test(journal[0]), "cerveau qui ne démarre plus : oublié, KORA-lite reprend")
    verifier(await chargerCerveau({ stockage: stockage(), demarrer: moteur() }) === null, "rien d'installé : KORA-lite seul")
}
// 7. retirer
{
    const p = await paquet(), s = stockage()
    await installerCerveau(base(p, s))
    await retirerCerveau({ stockage: s })
    verifier(s.d.size === 0 && !s.info("actuel"), "retirer : tout est effacé")
}
// 8. à l'analyse : trop lent ou en erreur → null (KORA-lite répond seul)
{
    const lent = { probas: () => new Promise((ok) => setTimeout(() => ok({ legitime: 0 }), 200)) }
    const casse = { probas: async () => { throw new Error("x") } }
    const bon = { probas: async () => ({ legitime: 0.2 }) }
    verifier(await probasRenforcees(lent, "t", 50) === null, "réponse trop lente : KORA-lite répond seul")
    verifier(await probasRenforcees(casse, "t") === null, "erreur du cerveau : KORA-lite répond seul")
    verifier(await probasRenforcees(null, "t") === null, "pas de cerveau : KORA-lite répond seul")
    verifier((await probasRenforcees(bon, "t")).legitime === 0.2, "cerveau rapide : sa réponse est utilisée")
}
// 9. consulter (pour afficher la taille avant l'accord) : seul le manifeste est lu
{
    const p = await paquet(), net = reseau(p)
    const info = await consulterCerveau({ adresse: ADRESSE, fetch: net, categories: CAT })
    verifier(info.version === "1.0.0" && info.taille > 0 && net.appels.length === 1, "consulter : seul le manifeste est lu, taille connue avant l'accord")
    let refus = ""
    try { verifierManifeste({ ...p.m, adopte: false }) } catch (e) { refus = e.message }
    verifier(/non adopté/.test(refus), "un cerveau non adopté n'est jamais proposé")
}

process.exit(echecs ? 1 : 0)
