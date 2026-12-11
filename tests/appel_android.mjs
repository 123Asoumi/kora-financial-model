// Lot 5 : « Suivre un appel » dans l'appli Android, en français, SANS serveur ni réseau.
//
//   node tests/appel_android.mjs      (lancé aussi par python -m pytest tests/)
//
// Chromium joue le rôle de la WebView d'Android : un faux pont Capacitor (window.androidBridge,
// Capacitor.nativePromise / nativeCallback) et un faux plugin VoixKora qui « entend » un appel
// d'arnaque phrase par phrase, comme la reconnaissance vocale d'Android. Le téléphone n'a pas de réseau
// (navigator.onLine = false, toute requête extérieure est bloquée et comptée).
// On vérifie : l'appel est suivi par le téléphone (pas d'enregistrement envoyé), le texte s'affiche en
// direct, puis les questions et un verdict « arnaque » arrivent, sans aucune requête extérieure.
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const { chromium } = createRequire(import.meta.url)("playwright")
const WEB = fileURLToPath(new URL("../web/", import.meta.url))
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png",
    ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" }
const serveur = createServer(async (req, res) => {
    const chemin = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "") || "index.html"
    try { const corps = await readFile(join(WEB, chemin)); res.writeHead(200, { "Content-Type": TYPES[extname(chemin)] || "application/octet-stream" }); res.end(corps) } catch (_) { res.writeHead(404); res.end() }
})
await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok))
const ORIGINE = `http://127.0.0.1:${serveur.address().port}`

const navigateur = await chromium.launch()
const contexte = await navigateur.newContext({ viewport: { width: 400, height: 820 }, serviceWorkers: "block" })
const exterieur = []
// la sonde de connexion (favicon de Hugging Face, sans aucune donnée) n'envoie rien : on la met de côté
const SONDE = /huggingface\.co\/favicon\.ico/
await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => { exterieur.push(route.request().url()); route.abort("internetdisconnected") })

// Le faux Android : il doit exister AVANT que capacitor-core.js se charge
await contexte.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "onLine", { get: () => false })
    window.androidBridge = { postMessage() {} }
    const journal = (window.__journal = [])
    const ecouteurs = {} // "Plugin:evenement" → [callback]
    let id = 0
    const entete = (name) => ({ name, methods: { find: (f) => (f({ name: "addListener" }) ? { name: "addListener", rtype: "callback" } : { name: "x", rtype: "promise" }) } })
    // ce que l'oreille du téléphone va « entendre », phrase par phrase
    const PHRASES = ["Allô bonjour, je suis l'agent du service client MTN Mobile Money.",
        "Il y a une erreur sur votre compte, il sera bloqué aujourd'hui.",
        "Vous allez recevoir un code par SMS, donnez-moi ce code tout de suite pour débloquer."]
    let cumul = "", minuterie = null
    const emettre = (plugin, evenement, donnees) => (ecouteurs[`${plugin}:${evenement}`] || []).forEach((cb) => cb(donnees))
    const reponses = {
        "VoixKora.disponible": () => ({ parole: false, ecoute: true }),
        "VoixKora.etatAppel": () => ({ enCours: true, haut: true }),
        "VoixKora.demarrerEcouteAppel": () => {
            cumul = ""
            let i = 0
            minuterie = setInterval(() => {
                if (i >= PHRASES.length) return
                emettre("VoixKora", "appel", { etat: "niveau", niveau: 0.7 })
                cumul = `${cumul} ${PHRASES[i++]}`.trim()
                emettre("VoixKora", "appel", { etat: "texte", texte: cumul })
            }, 150)
            return {}
        },
        "VoixKora.finirEcouteAppel": () => { clearInterval(minuterie); return { texte: cumul } },
        "BulleKora.etat": () => ({ superposition: false, active: false }),
        "MiseAJour.version": () => ({ version: "1.0.15" }),
    }
    window.__emettre = emettre
    window.Capacitor = {
        PluginHeaders: ["VoixKora", "BulleKora", "MiseAJour"].map(entete),
        nativePromise: async (plugin, methode, options) => {
            journal.push(`${plugin}.${methode}`)
            const f = reponses[`${plugin}.${methode}`]
            return f ? f(options) : {}
        },
        nativeCallback: (plugin, methode, options, cb) => {
            const n = `cb${++id}`
            if (methode === "addListener") (ecouteurs[`${plugin}:${options.eventName}`] ||= []).push(cb)
            return n
        },
    }
})

const page = await contexte.newPage()
const erreurs = []
page.on("pageerror", (e) => erreurs.push(String(e)))
let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }

await page.goto(`${ORIGINE}/index.html`)
await page.evaluate(() => localStorage.setItem("kora-onb", "1"))
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
verifier(await page.evaluate(() => window.Capacitor.isNativePlatform?.() && window.Capacitor.getPlatform() === "android"), "la page se croit dans l'appli Android")

// la bulle demande « Suivre un appel »
await page.evaluate(() => window.__emettre("BulleKora", "appel", {}))
await page.waitForSelector(".carte-appel", { timeout: 10000 })
await page.waitForFunction(() => /code/.test(document.querySelector(".appel-entendu")?.textContent || ""), null, { timeout: 10000 })
verifier(true, "le texte de l'appel s'affiche en direct")
await page.click('.carte-appel [data-a="fin"]')

// les questions : qui appelait, ce qu'il demandait, une capture ?
for (const reponse of ["Quelqu'un qui se dit agent", "Un code ou mon PIN", "Non, rien reçu"]) {
    const bouton = page.locator("#puces-actives button", { hasText: reponse })
    await bouton.waitFor({ timeout: 10000 })
    await bouton.click()
}
await page.waitForSelector("article.verdict", { timeout: 15000 })
const statut = await page.locator("article.verdict .statut").innerText()
verifier(/arnaque/i.test(statut), `verdict de l'appel : ${statut}`)
verifier(/donnez-moi ce code/.test(await page.locator("details.transcription p").first().textContent()), "« Ce que j'ai entendu » contient l'appel transcrit par le téléphone")

const journal = await page.evaluate(() => window.__journal)
verifier(journal.includes("VoixKora.demarrerEcouteAppel") && journal.includes("VoixKora.finirEcouteAppel"), "l'oreille du téléphone a été utilisée")
verifier(!(await page.evaluate(() => /Je transcris l'appel/.test(document.body.innerText))), "aucune transcription par le serveur")
const versLeServeur = exterieur.filter((u) => !SONDE.test(u) && /hf\.space|huggingface|gradio|jsdelivr/.test(u))
verifier(versLeServeur.length === 0, `aucune requête vers le service en ligne (${versLeServeur.length})`)
// seules restent les polices de la page (déjà là avant, leur échec ne gêne rien)
const autres = exterieur.filter((u) => !SONDE.test(u) && !/fonts\.(googleapis|gstatic)\.com/.test(u))
verifier(autres.length === 0, `aucune autre requête extérieure${autres.length ? ` : ${autres.join(", ")}` : ""}`)
verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? ` : ${erreurs.join(" | ")}` : ""}`)

await navigateur.close()
serveur.close()
if (echecs) { console.error(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Suivre un appel dans l'appli Android : sans serveur ni réseau.")
