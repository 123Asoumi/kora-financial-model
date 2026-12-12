// Lot 4 : le vrai moteur du cerveau renforcé (Transformers.js + ONNX Runtime WebAssembly) dans Chromium.
//
// Avec le minuscule modèle de test (tests/cerveau_test/, fabriqué par lite/distillation/modele_de_test.py) :
// téléchargement avec accord, vérification SHA-256, autotest, probabilités IDENTIQUES à celles de Python
// (onnxruntime), puis fonctionnement sans réseau au démarrage suivant. Aucune requête vers l'extérieur.
//
//   python lite/distillation/paquet.py tests/cerveau_test modeles/paquet_test --adopte --version 0.0.1
//   node tests/cerveau_navigateur.mjs
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { readFileSync } from "node:fs"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const { chromium } = createRequire(import.meta.url)("playwright")
const RACINE = fileURLToPath(new URL("../", import.meta.url))
const PAQUET = join(RACINE, "modeles", "paquet_test")
const ATTENDU = JSON.parse(readFileSync(join(RACINE, "tests", "cerveau_test", "attendu.json"), "utf8"))
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" }
const servis = []
const serveur = createServer(async (req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "")
    const fichier = p.startsWith("paquet/") ? join(PAQUET, p.slice(7)) : p ? join(RACINE, "web", p) : null
    servis.push(p)
    if (!p) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<!doctype html><title>essai</title>") }
    try { const corps = await readFile(fichier); res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream" }); res.end(corps) } catch (_) { res.writeHead(404); res.end() }
})
await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok))
const ORIGINE = `http://127.0.0.1:${serveur.address().port}`

let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }

const navigateur = await chromium.launch()
const contexte = await navigateur.newContext({ serviceWorkers: "block" })
const exterieur = []
await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => { exterieur.push(route.request().url()); route.abort("internetdisconnected") })
const page = await contexte.newPage()
const erreurs = []
page.on("pageerror", (e) => erreurs.push(String(e)))
await page.goto(`${ORIGINE}/`)

// 1. sans accord : rien n'est téléchargé
const sansAccord = await page.evaluate(async (adresse) => {
    const c = await import("/cerveau-fort.js")
    return c.installerCerveau({ adresse, accord: false, stockage: c.stockageCerveau(), forcer: true, seuils: { suspect: 0.5, arnaque: 0.7 } })
}, `${ORIGINE}/paquet/`)
verifier(sansAccord === "pas-d-accord" && !servis.some((p) => p.startsWith("paquet/")), `sans l'accord de l'utilisateur : rien n'est téléchargé (${sansAccord})`)

// 2. avec accord : téléchargé, vérifié, mis à l'essai
const inst = await page.evaluate(async (adresse) => {
    const c = await import("/cerveau-fort.js")
    const etapes = []
    const debut = performance.now()
    const e = await c.installerCerveau({ adresse, accord: true, stockage: c.stockageCerveau(), forcer: true,
        categories: ["legitime", "demande_code", "faux_depot", "faux_gain", "compte_bloque", "faux_emploi", "faux_investissement", "faux_proche", "faux_colis", "chantage"], seuils: { suspect: 0.5, arnaque: 0.7 },
        progression: (f, t) => etapes.push(Math.round((100 * f) / t)) })
    return { e, etapes, ms: performance.now() - debut }
}, `${ORIGINE}/paquet/`)
verifier(inst.e === "installe", `avec accord : téléchargé, empreintes vérifiées, autotest réussi (${inst.e}, ${Math.round(inst.ms)} ms)`)
verifier(inst.etapes.at(-1) === 100, `progression affichée jusqu'à 100 % (${inst.etapes.join(", ")})`)

// 3. démarrage suivant, SANS réseau : le cerveau vient du stockage, mêmes probabilités que Python
await page.reload()
await page.evaluate(async () => { window.__c = await import("/cerveau-fort.js") })
await contexte.setOffline(true)
const n0 = servis.length
const res = await page.evaluate(async (phrases) => {
    const c = window.__c
    const cerveau = await c.chargerCerveau({ stockage: c.stockageCerveau() })
    if (!cerveau) return null
    const sortie = []
    for (const p of phrases) { const d = performance.now(); const pr = await cerveau.probas(p); sortie.push({ pr, ms: performance.now() - d }) }
    return { version: cerveau.version, sortie }
}, ATTENDU.map((a) => a.texte)).catch((e) => ({ erreur: String(e) }))
verifier(res && res.version === "0.0.1", `sans réseau, au démarrage suivant : le cerveau est chargé depuis le stockage (${res?.version ?? res?.erreur})`)
if (res?.sortie) {
    let ecart = 0
    res.sortie.forEach((s, i) => { for (const [c, p] of Object.entries(ATTENDU[i].probas)) ecart = Math.max(ecart, Math.abs(p - s.pr[c])) })
    verifier(ecart < 1e-3, `probabilités identiques à Python/onnxruntime (écart max ${ecart.toExponential(1)})`)
    const ms = res.sortie.map((s) => s.ms).sort((a, b) => a - b)
    console.log(`     temps par message (modèle de test, ordinateur) : ${ms.map((x) => Math.round(x)).join(", ")} ms`)
}
verifier(servis.slice(n0).every((p) => !p.startsWith("paquet/")), "sans réseau : aucun fichier du paquet redemandé")

// 4. un fichier corrompu : refusé, rien n'est gardé, l'ancien cerveau reste
await contexte.setOffline(false)
const corrompu = await page.evaluate(async (adresse) => {
    const c = await import("/cerveau-fort.js")
    const s = c.stockageCerveau()
    const vrai = window.fetch
    const faux = async (u, o) => {
        const r = await vrai(u, o)
        if (String(u).endsWith("cerveau.json")) { const m = await r.json(); m.version = "0.0.2"; return new Response(JSON.stringify(m)) }
        if (String(u).endsWith("model_quantized.onnx")) { const b = new Uint8Array(await r.arrayBuffer()); b[100] ^= 1; return new Response(b) }
        return r
    }
    const e = await c.installerCerveau({ adresse, accord: true, stockage: s, fetch: faux, forcer: true, seuils: { suspect: 0.5, arnaque: 0.7 } })
    const cles = (await (await caches.open("kora-cerveau")).keys()).map((r) => new URL(r.url).pathname)
    return { e, actuel: s.info("actuel"), v2: cles.filter((k) => k.startsWith("/v0.0.2/")).length }
}, `${ORIGINE}/paquet/`)
verifier(corrompu.e.startsWith("refuse") && corrompu.e.includes("SHA-256") && corrompu.actuel === "0.0.1" && corrompu.v2 === 0,
    `modèle corrompu : refusé, rien gardé, l'ancien cerveau reste (${corrompu.e})`)

// 5. retirer : KORA-lite seul
const retire = await page.evaluate(async () => {
    const c = await import("/cerveau-fort.js")
    await c.retirerCerveau({ stockage: c.stockageCerveau() })
    return { cerveau: await c.chargerCerveau({ stockage: c.stockageCerveau() }), cles: (await (await caches.open("kora-cerveau")).keys()).length }
})
verifier(retire.cerveau === null && retire.cles === 0, "retirer le cerveau : place libérée, KORA-lite seul")

const horsSonde = exterieur.filter((u) => !/huggingface\.co\/favicon\.ico/.test(u)) // la sonde de connexion n'envoie aucune donnée
verifier(horsSonde.length === 0, `aucune requête vers l'extérieur (${horsSonde.length}${horsSonde.length ? " : " + horsSonde.slice(0, 3).join(", ") : ""})`)
verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? " : " + erreurs.join(" | ") : ""}`)
await navigateur.close()
serveur.close()
process.exit(echecs ? 1 : 0)
