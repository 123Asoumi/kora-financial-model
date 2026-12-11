// Test « mode avion » : KORA doit donner verdict, raisons et conseil sans aucun réseau.
//
//   node tests/mode_avion.mjs            (lancé aussi par python -m pytest tests/)
//
// Scénario, comme pour un vrai utilisateur de l'appli web :
//   1. première visite avec internet : le service worker met l'appli en cache ;
//   2. on coupe le réseau (navigateur hors ligne, aucun accès à internet ni au serveur) ;
//   3. on recharge l'appli, on colle un message, puis on envoie une capture d'écran ;
//   4. chaque fois : un verdict, des raisons, un conseil, et aucun message d'erreur bloquant.
// Les services extérieurs (Space Hugging Face, polices Google, CDN) sont bloqués tout du long :
// l'essentiel ne doit jamais en dépendre.
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// require (et pas import) : trouve aussi un Playwright installé globalement (NODE_PATH)
const { chromium } = createRequire(import.meta.url)("playwright")

const WEB = fileURLToPath(new URL("../web/", import.meta.url))
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
    ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json", ".traineddata": "application/octet-stream" }

const serveur = createServer(async (req, res) => {
    const chemin = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "")
    try {
        const corps = await readFile(join(WEB, chemin.endsWith("/") || !chemin ? join(chemin, "index.html") : chemin))
        res.writeHead(200, { "Content-Type": TYPES[extname(chemin)] || (chemin ? "application/octet-stream" : "text/html") })
        res.end(corps)
    } catch (_) { res.writeHead(404); res.end() }
})
await new Promise((ok) => serveur.listen(0, "127.0.0.1", ok))
const ORIGINE = `http://127.0.0.1:${serveur.address().port}`

const navigateur = await chromium.launch()
const contexte = await navigateur.newContext({ viewport: { width: 400, height: 820 }, serviceWorkers: "allow" })
const exterieur = []
await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => { exterieur.push(route.request().url()); route.abort("internetdisconnected") })
const page = await contexte.newPage()
const erreurs = []
page.on("pageerror", (e) => erreurs.push(String(e)))

let echecs = 0
function verifier(ok, quoi) {
    console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`)
    if (!ok) echecs++
}

// 1. première visite, avec réseau : le service worker s'installe et met tout en cache
await page.goto(`${ORIGINE}/index.html`)
await page.evaluate(() => localStorage.setItem("kora-onb", "1")) // l'accueil a déjà été vu
await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return r.active?.state })
// (waitForFunction n'attend pas les fonctions async : on interroge le cache depuis ici)
let enCache = false
for (let i = 0; i < 60 && !enCache; i++) {
    enCache = await page.evaluate(async () => {
        const nom = (await caches.keys()).find((k) => /^kora-\d/.test(k))
        return !!nom && !!(await (await caches.open(nom)).match("vendor/tesseract/lang/fra.traineddata"))
    })
    if (!enCache) await new Promise((ok) => setTimeout(ok, 500))
}
verifier(enCache, "première visite : l'appli et Tesseract sont mis en cache")

/** Pose une question à KORA et renvoie sa réponse (le texte des nouveaux messages de KORA). */
async function demander(question) {
    const avant = await page.locator(".msg-kora").count()
    await page.fill("#saisie", question)
    await page.click("#envoyer")
    await page.waitForFunction((n) => {
        const m = [...document.querySelectorAll(".msg-kora")].slice(n)
        return m.some((x) => !x.querySelector(".tape") && x.innerText.length > 60 && !/Je réfléchis/.test(x.innerText))
    }, avant, { timeout: 15000 }).catch(() => {})
    return page.evaluate((n) => [...document.querySelectorAll(".msg-kora")].slice(n).map((x) => x.innerText).join(" "), avant)
}
const versLeSpace = () => exterieur.filter((u) => !/huggingface\.co\/favicon\.ico/.test(u) && /gradio|hf\.space|huggingface/.test(u)).length

// 1 bis. avec internet : les questions qui ont une fiche (lot 2) ne passent jamais par le serveur
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
const QUESTIONS = [
    ["Mon compte MoMo est bloqué d'après un SMS, comment je fais pour le débloquer ?", /débloquer/],
    ["Comment signaler un arnaqueur ?", /plainte/],
    ["On m'a demandé mon code secret au téléphone, je dois le donner ?", /ne se donnent à personne/],
]
for (const [q, attendu] of QUESTIONS) verifier(attendu.test(await demander(q)), `en ligne, fiche sans serveur : « ${q.slice(0, 40)}… »`)
verifier(versLeSpace() === 0, `en ligne : aucun appel au Space pour ces questions (${versLeSpace()})`)
// témoin : une question qu'aucune fiche ne couvre n'ouvre pas de discussion libre : KORA-lite n'est pas
// un modèle conversationnel, il l'affiche (carte animée) et dit comment s'en servir, sans appeler le Space
const temoin = await demander("Est-ce que tu peux me raconter une blague sur les chats ?")
verifier(await page.locator("#non-conv").isVisible(), "témoin : question hors sujet → carte « modèle non conversationnel »")
verifier(/pas un modèle conversationnel/.test(temoin), "témoin : KORA explique qu'on ne discute pas avec lui")
verifier(versLeSpace() === 0, `témoin : aucun appel au Space (${versLeSpace()})`)
await page.click("#non-conv .nc-compris")
await page.click("#nouveau").catch(() => {})

// 2. mode avion
await contexte.setOffline(true)
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })
verifier(await page.evaluate(() => !navigator.onLine), "le navigateur est bien hors ligne")
verifier(await page.locator("#hors-ligne").isVisible(), "KORA signale « Fon et assistant disponibles avec internet »")

async function dernierVerdict(nombre) {
    await page.waitForFunction((n) => document.querySelectorAll("article.verdict").length >= n, nombre, { timeout: 60000 })
        .catch(async (e) => { console.error((await page.locator("#fil").innerText()).slice(-600)); throw e })
    return page.evaluate(() => {
        const v = [...document.querySelectorAll("article.verdict")].pop()
        return { statut: v.querySelector(".statut")?.textContent || "", raisons: v.querySelectorAll("h3 + ul li").length,
            conseil: v.querySelector(".conseil")?.textContent || "" }
    })
}
function erreurBloquante() {
    return page.evaluate(() => !!document.querySelector(".detail-erreur") || /n'a pas pu être chargé/.test(document.body.innerText))
}

// 3a. texte collé
await page.click("#idees button:first-child")
await page.fill("#saisie", "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp")
await page.click("#envoyer")
const v1 = await dernierVerdict(1)
verifier(/arnaque|suspect/i.test(v1.statut), `texte collé : verdict (${v1.statut})`)
verifier(v1.raisons > 0, `texte collé : raisons (${v1.raisons})`)
verifier(v1.conseil.length > 20, "texte collé : conseil")

// 3b. capture d'écran (dessinée dans le navigateur, lue par Tesseract embarqué)
await page.evaluate(async () => {
    const c = document.createElement("canvas")
    c.width = 900; c.height = 260
    const g = c.getContext("2d")
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = "#000"; g.font = "34px sans-serif"
    const lignes = ["Felicitations ! Votre numero a gagne", "500 000 FCFA au tirage Moov. Pour retirer,", "envoyez 5 000 FCFA de frais au 01 97 12 34 56."]
    lignes.forEach((l, i) => g.fillText(l, 30, 70 + i * 60))
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], "capture.png", { type: "image/png" }))
    const entree = document.getElementById("fichier")
    entree.files = dt.files
    entree.dispatchEvent(new Event("change", { bubbles: true }))
})
const v2 = await dernierVerdict(2)
verifier(/arnaque|suspect/i.test(v2.statut), `capture : verdict (${v2.statut})`)
verifier(v2.raisons > 0, `capture : raisons (${v2.raisons})`)
verifier(v2.conseil.length > 20, "capture : conseil")

verifier(await page.locator('article.verdict [data-a="fon"]').count() === 0, "pas de bouton « Voir en fon » sans internet")

// 3c. une question libre : réponse écrite à la main (reponses.js), tout de suite, sans le serveur
const debut = Date.now()
const reponse = await demander("On m'a demandé mon code secret au téléphone, est-ce que c'est normal ?")
verifier(/code/i.test(reponse) && !/ne répond pas/i.test(reponse) && Date.now() - debut < 15000, "question libre : réponse locale sans serveur")

verifier(!(await erreurBloquante()), "aucun message d'erreur bloquant")
verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? ` : ${erreurs.join(" | ")}` : ""}`)

await navigateur.close()
serveur.close()
if (echecs) { console.error(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Mode avion : tout fonctionne sans réseau.")
