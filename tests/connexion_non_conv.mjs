// Test : KORA détecte vraiment la connexion (pas seulement navigator.onLine) et l'affiche,
// et présente KORA-lite comme un modèle non conversationnel (carte animée à chaque essai de bavardage).
//
//   node tests/connexion_non_conv.mjs     (lancé aussi par python -m pytest tests/)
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
const contexte = await navigateur.newContext({ viewport: { width: 400, height: 820 } })
// « internet » simulé : la sonde (favicon de Hugging Face) répond ou non ; tout le reste de l'extérieur est coupé
let internet = true
const versLeSpace = []
await contexte.route((url) => !url.href.startsWith(ORIGINE), (route) => {
    const u = route.request().url()
    if (/huggingface\.co\/favicon\.ico/.test(u)) return internet ? route.fulfill({ status: 200, body: "" }) : route.abort("internetdisconnected")
    if (/gradio|hf\.space|huggingface/.test(u)) versLeSpace.push(u)
    route.abort("internetdisconnected")
})
const page = await contexte.newPage()
const erreurs = []
page.on("pageerror", (e) => erreurs.push(String(e)))
let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }
const reseau = () => page.getAttribute("#reseau", "data-etat")
const attendreReseau = (etat) => page.waitForFunction((e) => document.getElementById("reseau").dataset.etat === e, etat, { timeout: 15000 }).then(() => true, () => false)
const toastTexte = () => page.evaluate(() => { const t = document.getElementById("toast"); return t.hidden ? "" : t.textContent })

await page.goto(`${ORIGINE}/index.html`)
await page.evaluate(() => localStorage.setItem("kora-onb", "1"))
await page.reload()
await page.waitForFunction(() => document.body.classList.contains("s-chat"), null, { timeout: 30000 })

// 1. connexion réelle détectée
verifier(await attendreReseau("en-ligne"), "avec internet : « En ligne » dans l'en-tête")
verifier(await page.locator(".sous-etat").innerText().then((t) => /Modèle non conversationnel/.test(t)), "« Modèle non conversationnel » sous « Prêt à vérifier »")
verifier(await page.locator("#hors-ligne").isHidden(), "avec internet : pas de bandeau « hors connexion »")

// 2. le téléphone se croit connecté (navigator.onLine vrai) mais internet ne passe plus : la sonde le voit
internet = false
await page.evaluate(() => dispatchEvent(new Event("online")))
verifier(await attendreReseau("hors-ligne"), "internet coupé (Wi-Fi sans internet) : « Hors ligne »")
verifier(/Hors connexion/.test(await page.locator("#hors-ligne").innerText()), "bandeau « Hors connexion : la vérification marche quand même »")
verifier(/hors connexion/i.test(await toastTexte()), "toast au passage hors connexion")

// 3. internet revient
internet = true
await page.evaluate(() => dispatchEvent(new Event("online")))
verifier(await attendreReseau("en-ligne"), "internet revenu : « En ligne »")
verifier(/Connexion rétablie/.test(await toastTexte()), "toast « Connexion rétablie »")
verifier(await page.locator("#hors-ligne").isHidden(), "internet revenu : bandeau retiré")

// 4. mode avion du système
await contexte.setOffline(true)
verifier(await attendreReseau("hors-ligne"), "mode avion : « Hors ligne » tout de suite")
await contexte.setOffline(false)
verifier(await attendreReseau("en-ligne"), "fin du mode avion : « En ligne »")

// 5. bavarder : la carte « modèle non conversationnel » s'affiche, à chaque fois
async function envoyer(texte) {
    await page.fill("#saisie", texte)
    await page.click("#envoyer")
    await page.waitForTimeout(900)
}
await envoyer("Coucou, bonjour, comment tu vas ?")
const carte = page.locator("#non-conv")
// attendre la carte (pas un délai fixe : sous charge, la réponse de KORA peut prendre plus d'une seconde)
const carteVisible = () => carte.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)
verifier(await carteVisible(), "« Coucou, bonjour, comment tu vas ? » → carte superposée")
verifier(/Modèle non conversationnel/.test(await carte.innerText()) && /pas un modèle conversationnel/.test(await carte.innerText()), "carte : « Modèle non conversationnel » et l'explication")
verifier(await page.evaluate(() => ["nc-tape", "nc-kora", "nc-barre", "nc-croix"].every((c) => getComputedStyle(document.querySelector("#non-conv ." + c)).animationName !== "none")), "carte : mini-animation (message tapé, KORA, barre et croix rouges)")
verifier(await page.evaluate(() => getComputedStyle(document.querySelector("#non-conv .nc-croix")).backgroundColor === "rgb(217, 48, 37)"), "croix rouge")
verifier(await page.evaluate(() => document.activeElement?.classList.contains("nc-compris")), "le bouton « Compris » a le focus")
await page.click("#non-conv .nc-compris")
verifier(await carte.isHidden(), "« Compris » ferme la carte")
await envoyer("ça va ?")
verifier(await carteVisible(), "deuxième essai (« ça va ? ») : la carte revient")
await page.keyboard.press("Escape")
verifier(await carte.isHidden(), "Échap ferme la carte")
await envoyer("Raconte-moi une blague")
verifier(await carteVisible(), "question hors sujet : la carte revient")
await page.click('#non-conv [data-nc="message"]')
verifier(await carte.isHidden() && (await page.getAttribute("#saisie", "placeholder")) === "Colle le message à vérifier…", "« Coller un message reçu » : prêt à vérifier")
await page.evaluate(() => { document.getElementById("saisie").placeholder = "" })
await page.click("#nouveau").catch(() => {})
await page.waitForTimeout(400)

// ce qui n'est pas du bavardage reste comme avant
await envoyer("merci")
verifier(await carte.isHidden(), "« merci » : réponse courte, pas de carte")
await envoyer("Comment signaler un arnaqueur ?")
await page.waitForTimeout(800)
verifier(await carte.isHidden(), "question d'aide couverte par une fiche : réponse, pas de carte")
verifier(versLeSpace.length === 0, `aucun appel au Space pour bavarder (${versLeSpace.length})`)

// 6. mouvements réduits : la carte reste lisible, sans animation
await page.emulateMedia({ reducedMotion: "reduce" })
await envoyer("salut")
await carteVisible()
verifier(await page.evaluate(() => getComputedStyle(document.querySelector("#non-conv .nc-tape")).animationName === "none"), "mouvements réduits : pas d'animation, image finale affichée")

verifier(erreurs.length === 0, `aucune erreur JavaScript${erreurs.length ? " : " + erreurs.join(" | ") : ""}`)
await navigateur.close()
serveur.close()
if (echecs) { console.log(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Connexion et « modèle non conversationnel » : tout est bon.")
