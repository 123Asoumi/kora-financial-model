// Lot 4 : le cerveau renforcé dans la vraie appli (web/index.html), avec le minuscule modèle de test.
// Paramètres → « Télécharger (… Mo, en Wi-Fi) » → puis, SANS réseau, un message est analysé par le
// cerveau renforcé ; « Retirer » rend la main à KORA-lite. config.js est servi avec l'adresse du paquet de test.
//
//   python lite/distillation/paquet.py tests/cerveau_test modeles/paquet_test --adopte --version 0.0.1
//   node tests/cerveau_appli.mjs
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const { chromium } = createRequire(import.meta.url)("playwright")
const RACINE = fileURLToPath(new URL("../", import.meta.url))
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css",
    ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" }
let ORIGINE = ""
const paquet = []
const serveur = createServer(async (req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "") || "index.html"
    if (p.startsWith("paquet/")) paquet.push(p)
    try {
        let corps = await readFile(p.startsWith("paquet/") ? join(RACINE, "modeles", "paquet_test", p.slice(7)) : join(RACINE, "web", p))
        if (p === "config.js") corps = String(corps).replace('CERVEAU_FORT_EN_LIGNE = ""', `CERVEAU_FORT_EN_LIGNE = "${ORIGINE}/paquet/"`)
        res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream" })
        res.end(corps)
    } catch (_) { res.writeHead(404); res.end() }
})
await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok))
ORIGINE = `http://127.0.0.1:${serveur.address().port}`

let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }

const navigateur = await chromium.launch()
const contexte = await navigateur.newContext({ viewport: { width: 400, height: 820 }, serviceWorkers: "allow" })
const exterieur = []
await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => { exterieur.push(route.request().url()); route.abort("internetdisconnected") })
const page = await contexte.newPage()
const erreurs = []
page.on("pageerror", (e) => erreurs.push(String(e)))

await page.goto(`${ORIGINE}/index.html`)
await page.evaluate(() => localStorage.setItem("kora-onb", "1"))
await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)
for (let i = 0; i < 60; i++) {
    if (await page.evaluate(async () => { const n = (await caches.keys()).find((k) => /^kora-\d/.test(k)); return !!n && !!(await (await caches.open(n)).match("cerveau-fort.js")) })) break
    await new Promise((ok) => setTimeout(ok, 500))
}
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
verifier(paquet.length === 0, "au démarrage : rien n'est téléchargé sans l'accord de l'utilisateur")

// Paramètres : le bouton annonce la taille ; seul le manifeste a été lu
await page.evaluate(() => document.querySelector('[data-nav="reglages"]').click())
await page.waitForSelector("#r-cerveau:not([hidden])", { timeout: 10000 })
const libelle = await page.locator("#r-cerveau").innerText()
verifier(/Télécharger \(\d+ Mo, en Wi-Fi\)/.test(libelle) && paquet.every((p) => p === "paquet/cerveau.json"), `Paramètres : « ${libelle} », seul le manifeste a été lu`)
await page.click("#r-cerveau")
await page.waitForFunction(() => /Installé/.test(document.querySelector("#r-cerveau-etat").textContent), null, { timeout: 60000 })
verifier(/Retirer/.test(await page.locator("#r-cerveau").innerText()), "après l'appui : installé, bouton « Retirer »")
await page.click('#voile-reglages [data-fermer]')

// sans réseau, au démarrage suivant : le message est analysé par le cerveau renforcé
await contexte.setOffline(true)
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
await page.waitForTimeout(3500) // le cerveau démarre 2,5 s après l'accueil
const n0 = paquet.length
await page.click("#idees button:first-child")
await page.fill("#saisie", "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp")
await page.click("#envoyer")
await page.waitForFunction(() => document.querySelectorAll("article.verdict").length >= 1, null, { timeout: 60000 })
const v = await page.evaluate(() => { const a = [...document.querySelectorAll("article.verdict")].pop(); return { statut: a.querySelector(".statut").textContent, source: a.querySelector(".source-modele").textContent } })
verifier(/Arnaque/.test(v.statut) && /cerveau renforcé/.test(v.source), `sans réseau : verdict « ${v.statut} », par le cerveau renforcé`)
verifier(paquet.length === n0, "sans réseau : aucun fichier du paquet redemandé")

// retirer : KORA-lite reprend
await contexte.setOffline(false)
await page.evaluate(() => document.querySelector('[data-nav="reglages"]').click())
await page.waitForFunction(() => /Retirer/.test(document.querySelector("#r-cerveau").textContent), null, { timeout: 10000 })
await page.click("#r-cerveau")
await page.waitForFunction(() => /Télécharger/.test(document.querySelector("#r-cerveau").textContent), null, { timeout: 10000 })
await page.click('#voile-reglages [data-fermer]')
await page.click("#nouveau").catch(() => {})
await page.click("#idees button:first-child")
await page.fill("#saisie", "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp")
await page.click("#envoyer")
await page.waitForFunction(() => document.querySelectorAll("article.verdict").length >= 1, null, { timeout: 60000 })
const v2 = await page.evaluate(() => [...document.querySelectorAll("article.verdict")].pop().querySelector(".source-modele").textContent)
verifier(/KORA-lite/.test(v2), "après « Retirer » : KORA-lite analyse seul")

// sans rapport avec le cerveau : les polices de la page et la vérification hebdomadaire de KORA-lite (lot 3)
const autres = exterieur.filter((u) => !/fonts\.(googleapis|gstatic)\.com|\/web\/modele\.json$|huggingface\.co\/favicon\.ico/.test(u)) // + sonde de connexion, sans donnée
verifier(autres.length === 0, `aucune autre requête vers l'extérieur (polices et mise à jour de KORA-lite mises à part) (${autres.length}${autres.length ? " : " + autres.slice(0, 3).join(", ") : ""})`)
verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? " : " + erreurs.join(" | ") : ""}`)
await navigateur.close()
serveur.close()
process.exit(echecs ? 1 : 0)
