// Lot 2 : l'assistant gratuit répond aux 30 questions types (tests/questions_assistant.json)
// avec la bonne fiche, sans aucun appel au serveur.
//
//   node tests/assistant_hors_ligne.mjs      (lancé aussi par python -m pytest tests/)
import { readFileSync } from "node:fs"

// Tout accès réseau fait échouer le test
let appels = 0
globalThis.fetch = () => { appels++; throw new Error("appel réseau interdit") }
globalThis.XMLHttpRequest = class { constructor() { appels++; throw new Error("appel réseau interdit") } }
globalThis.WebSocket = class { constructor() { appels++; throw new Error("appel réseau interdit") } }

const { chercherFiche, FICHES } = await import("../web/reponses.js")
const { questions } = JSON.parse(readFileSync(new URL("questions_assistant.json", import.meta.url)))

const ids = new Set(FICHES.map((f) => f.id))
let justes = 0
const debut = performance.now()
for (const { question, fiche } of questions) {
    if (!ids.has(fiche)) throw new Error(`fiche inconnue dans le jeu de questions : ${fiche}`)
    const r = chercherFiche(question)
    const ok = r.id === fiche
    if (ok) justes++
    console.log(`${ok ? "ok  " : "ÉCHEC"} ${fiche.padEnd(16)} ${ok ? "" : `→ ${r.id} `}(${r.score.toFixed(2)}) ${question}`)
}
const ms = (performance.now() - debut) / questions.length
console.log(`\n${justes}/${questions.length} bonnes fiches · ${appels} appel(s) réseau · ${ms.toFixed(2)} ms par question`)

// une question hors sujet ne doit pas recevoir une fiche au hasard
for (const q of ["Quelle est la capitale du Japon ?", "Tu aimes le football ?", "Raconte-moi une blague", "Bonjour, comment s'appelle ton créateur ?", "je veux acheter du pain"]) {
    const r = chercherFiche(q)
    console.log(`${r.id === "defaut" ? "ok  " : "ÉCHEC"} hors sujet → ${r.id} (${r.score.toFixed(2)}) ${q}`)
    if (r.id !== "defaut") justes = -1
}
if (justes !== questions.length || appels) process.exit(1)
