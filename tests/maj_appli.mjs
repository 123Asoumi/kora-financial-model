// Mise à jour de l'appli Android : plus de blocage ni de « Réessaie ».
//
//   node tests/maj_appli.mjs      (lancé aussi par python -m pytest tests/)
//
// Chromium joue la WebView d'Android, avec un faux pont Capacitor et un faux plugin MiseAJour (le vrai,
// en Java, télécharge par le gestionnaire de téléchargements d'Android et installe par PackageInstaller).
// GitHub est simulé. On vérifie, scénario par scénario :
//   - silencieux : téléchargement automatique en Wi-Fi, puis installation sans rien demander quand on quitte l'appli ;
//   - confirmation : la mise à jour déjà téléchargée est proposée avec « Installer », un seul geste ;
//   - attente du Wi-Fi : « Mettre à jour » télécharge tout de suite (données mobiles), avec la progression, puis installe ;
//   - autorisation : après le passage par les réglages d'Android, l'installation reprend toute seule ;
//   - réseau en panne : pas de blocage, le bouton revient et KORA reprendra seul ;
//   - à jour : rien n'est proposé, les anciennes APK sont effacées.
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
let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }

async function scenario(nom, sc) {
    console.log(`— ${nom}`)
    const contexte = await navigateur.newContext({ viewport: { width: 400, height: 820 }, serviceWorkers: "block" })
    await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => {
        const u = route.request().url()
        if (u.startsWith("https://api.github.com/repos/123Asoumi/kora-financial-model/releases/latest")) {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({
                tag_name: sc.publiee || "v1.0.16", body: "",
                assets: [{ name: "KORA-lite-1.0.16.apk", size: 9209566, browser_download_url: "https://github.com/123Asoumi/kora-financial-model/releases/download/v1.0.16/KORA-lite-1.0.16.apk", digest: `sha256:${"a".repeat(64)}` }] }) })
        }
        return route.abort("internetdisconnected")
    })
    await contexte.addInitScript((sc) => {
        window.androidBridge = { postMessage() {} }
        const journal = (window.__journal = [])
        const ecouteurs = {}
        let id = 0, pret = !!sc.dejaPret, refusAutorisation = !!sc.autorisation
        const entete = (name) => ({ name, methods: { find: (f) => (f({ name: "addListener" }) ? { name: "addListener", rtype: "callback" } : { name: "x", rtype: "promise" }) } })
        const emettre = (plugin, evenement, donnees) => (ecouteurs[`${plugin}:${evenement}`] || []).forEach((cb) => cb(donnees))
        const erreur = (code, message) => Object.assign(new Error(message), { code })
        const reponses = {
            "VoixKora.disponible": () => ({ parole: false, ecoute: false }),
            "BulleKora.etat": () => ({ superposition: false, active: false }),
            "MiseAJour.version": () => ({ version: "1.0.15" }),
            "MiseAJour.etat": () => ({ pret, silencieux: !!sc.silencieux, autorise: true }),
            "MiseAJour.telecharger": async (o) => {
                if (sc.panne && !o.auto) { emettre("MiseAJour", "progres", { pourcent: -1, etat: "attente-reseau" }); throw erreur("RESEAU", "Le téléchargement n'a pas abouti (timeout). KORA-lite reprendra plus tard.") }
                if ((sc.attenteWifi || sc.panne) && o.auto) { emettre("MiseAJour", "progres", { pourcent: -1, etat: "attente-wifi" }); return { pret: false, enAttente: true } }
                for (const p of [10, 55, 100]) { emettre("MiseAJour", "progres", { pourcent: p, etat: "telechargement" }); await new Promise((ok) => setTimeout(ok, 150)) }
                pret = true
                return { pret: true, silencieux: !!sc.silencieux }
            },
            "MiseAJour.installer": () => {
                if (refusAutorisation) { refusAutorisation = false; throw erreur("AUTORISATION", "Autorise KORA-lite à installer des applis : la mise à jour reprendra toute seule à ton retour.") }
                return { silencieux: !!sc.silencieux }
            },
        }
        window.Capacitor = {
            PluginHeaders: ["VoixKora", "BulleKora", "MiseAJour"].map(entete),
            nativePromise: async (plugin, methode, options) => {
                journal.push({ appel: `${plugin}.${methode}`, options })
                const f = reponses[`${plugin}.${methode}`]
                return f ? f(options) : {}
            },
            nativeCallback: (plugin, methode, options, cb) => {
                if (methode === "addListener") (ecouteurs[`${plugin}:${options.eventName}`] ||= []).push(cb)
                return `cb${++id}`
            },
        }
        let cache = false
        Object.defineProperty(Document.prototype, "hidden", { get: () => cache, configurable: true })
        window.__visibilite = (visible) => { cache = !visible; document.dispatchEvent(new Event("visibilitychange")) }
    }, sc)
    const page = await contexte.newPage()
    const erreurs = []
    page.on("pageerror", (e) => erreurs.push(String(e)))
    await page.goto(`${ORIGINE}/index.html`)
    await page.evaluate(() => localStorage.setItem("kora-onb", "1"))
    await page.reload()
    await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
    const appels = async (n) => (await page.evaluate(() => window.__journal)).filter((j) => j.appel === `MiseAJour.${n}`)
    const attendreAppel = (n, combien = 1) => page.waitForFunction(([n, c]) => window.__journal.filter((j) => j.appel === `MiseAJour.${n}`).length >= c, [n, combien], { timeout: 15000 })
    await sc.verifier({ page, appels, attendreAppel })
    verifier(!/Réessaie/.test(await page.evaluate(() => document.body.innerText)), "aucun « Réessaie » affiché")
    verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? ` : ${erreurs.join(" | ")}` : ""}`)
    await contexte.close()
}

await scenario("Android 12+, KORA-lite installateur : tout se fait seul", {
    silencieux: true,
    async verifier({ page, appels, attendreAppel }) {
        await attendreAppel("telecharger")
        verifier((await appels("telecharger"))[0].options.auto === true, "téléchargement automatique, en Wi-Fi seulement (auto)")
        await page.waitForFunction(() => /toute seule quand tu quitteras/.test(document.getElementById("r-maj-etat").textContent), null, { timeout: 10000 })
        verifier(true, "« elle s'installera toute seule quand tu quitteras KORA-lite »")
        verifier(await page.locator("#maj").isHidden(), "aucune fenêtre à toucher")
        verifier((await appels("installer")).length === 0, "rien n'est installé pendant qu'on utilise l'appli")
        await page.evaluate(() => window.__visibilite(false))
        await attendreAppel("installer")
        verifier(true, "installation lancée quand on quitte l'appli")
    },
})

await scenario("Installation qui demande une confirmation : un seul geste", {
    dejaPret: true,
    async verifier({ page, appels, attendreAppel }) {
        await page.locator("#maj").waitFor({ timeout: 15000 })
        verifier((await page.locator("#maj-installer").innerText()) === "Installer", "la mise à jour déjà téléchargée est proposée avec « Installer »")
        verifier((await appels("telecharger")).length === 0, "rien n'est retéléchargé")
        await page.click("#maj-installer")
        await attendreAppel("installer")
        await page.waitForFunction(() => /Confirme/.test(document.getElementById("maj-texte").textContent), null, { timeout: 5000 })
        verifier(true, "« Confirme « Mettre à jour » sur l'écran d'Android »")
    },
})

await scenario("Pas de Wi-Fi : « Mettre à jour » télécharge tout de suite", {
    attenteWifi: true,
    async verifier({ page, appels, attendreAppel }) {
        await page.locator("#maj").waitFor({ timeout: 15000 })
        verifier((await page.locator("#maj-installer").innerText()) === "Mettre à jour", "bouton « Mettre à jour » proposé")
        await page.click("#maj-installer")
        await page.waitForFunction(() => /Téléchargement… \d+ %/.test(document.getElementById("maj-installer").textContent), null, { timeout: 5000 })
        verifier(true, "la progression s'affiche sur le bouton")
        await attendreAppel("installer")
        const t = await appels("telecharger")
        verifier(t.length === 2 && t[1].options.auto === false, "le second téléchargement passe par les données mobiles (auto = false)")
    },
})

await scenario("Autorisation d'installer : l'installation reprend au retour des réglages", {
    dejaPret: true, autorisation: true,
    async verifier({ page, attendreAppel }) {
        await page.locator("#maj").waitFor({ timeout: 15000 })
        await page.click("#maj-installer")
        await page.waitForFunction(() => /reprendra toute seule/.test(document.getElementById("maj-texte").textContent), null, { timeout: 5000 })
        verifier(true, "message : la mise à jour reprendra toute seule")
        await page.evaluate(() => { window.__visibilite(false); window.__visibilite(true) })
        await attendreAppel("installer", 2)
        verifier(true, "au retour dans l'appli, l'installation repart sans toucher de bouton")
    },
})

await scenario("Réseau en panne : pas de blocage", {
    panne: true,
    async verifier({ page }) {
        await page.locator("#maj").waitFor({ timeout: 15000 })
        await page.click("#maj-installer")
        await page.waitForFunction(() => document.getElementById("maj-installer").textContent === "Mettre à jour" && !document.getElementById("maj-installer").disabled, null, { timeout: 5000 })
        verifier(true, "le bouton revient, l'appli reste utilisable")
        verifier(/reprendra/.test(await page.locator("#maj-texte").innerText()), "le message dit que KORA reprendra tout seul")
    },
})

await scenario("Déjà à jour : rien n'est proposé, les anciennes APK sont effacées", {
    publiee: "v1.0.15",
    async verifier({ page, appels, attendreAppel }) {
        await attendreAppel("nettoyer")
        verifier(true, "anciennes APK effacées")
        verifier(await page.locator("#maj").isHidden(), "aucune fenêtre de mise à jour")
        verifier((await appels("telecharger")).length === 0, "rien n'est téléchargé")
    },
})

await navigateur.close()
serveur.close()
if (echecs) { console.error(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Mise à jour de l'appli : sans blocage.")
