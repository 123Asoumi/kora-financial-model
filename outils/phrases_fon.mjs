// Les phrases fixes de KORA à traduire en fon par des personnes (web/fon.json), pour que KORA réponde
// en fon SANS serveur ni traduction automatique (lot 5). Une phrase traduite ici est utilisée telle quelle,
// même hors ligne ; une phrase vide est traduite automatiquement par le service en ligne (s'il est là),
// sinon KORA la dit en français.
//
//   node outils/phrases_fon.mjs                     met fon.json à jour (ajoute les nouvelles phrases, garde les
//                                                   traductions) et écrit data/fon_a_traduire.csv pour les traducteurs
//   node outils/phrases_fon.mjs --importer FICHIER  reprend la colonne « fon » d'un CSV rempli (tableur, UTF-8)
//   node outils/phrases_fon.mjs --verifier          échoue si fon.json n'a pas toutes les phrases (test)
//
// Toujours faire relire une traduction par un locuteur natif : ce sont des conseils de sécurité.
import { readFileSync, writeFileSync } from "node:fs"
import { toutesLesPhrases } from "../web/phrases.js"
import { FICHES, PAR_DEFAUT } from "../web/reponses.js"

const racine = new URL("../", import.meta.url)
const FON = new URL("web/fon.json", racine)
const CSV = new URL("data/fon_a_traduire.csv", racine)
const modele = JSON.parse(readFileSync(new URL("web/kora_lite.json", racine), "utf8"))

/** Toutes les phrases fixes : verdicts, raisons, conseils, questions, boutons, puis les fiches de l'assistant. */
export function phrasesFixes() {
    return [...new Set([...toutesLesPhrases(modele.regles), ...FICHES.map((f) => f.reponse), PAR_DEFAUT])]
}

function lireCsv(texte) { // CSV simple, guillemets doublés ("") à l'intérieur d'un champ entre guillemets
    const lignes = [], ligne = []
    let champ = "", guillemets = false
    texte = texte.replace(/^﻿/, "")
    // séparateur : la virgule, ou le point-virgule d'un tableur en français (lu sur la ligne d'en-tête)
    const entete = texte.split(/\r?\n/, 1)[0]
    const sep = entete.includes(";") && !entete.includes(",") ? ";" : ","
    for (let i = 0; i < texte.length; i++) {
        const c = texte[i]
        if (guillemets) {
            if (c === '"' && texte[i + 1] === '"') { champ += '"'; i++ }
            else if (c === '"') guillemets = false
            else champ += c
        } else if (c === '"') guillemets = true
        else if (c === sep) { ligne.push(champ); champ = "" }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && texte[i + 1] === "\n") i++
            ligne.push(champ); champ = ""
            if (ligne.some((x) => x !== "")) lignes.push([...ligne])
            ligne.length = 0
        } else champ += c
    }
    ligne.push(champ)
    if (ligne.some((x) => x !== "")) lignes.push([...ligne])
    return lignes
}
const champCsv = (t) => `"${String(t).replace(/"/g, '""')}"`

const fon = JSON.parse(readFileSync(FON, "utf8"))
const liste = phrasesFixes()
const arg = process.argv[2]

if (arg === "--verifier") {
    const manque = liste.filter((p) => !(p in fon.phrases))
    const traduites = liste.filter((p) => (fon.phrases[p] || "").trim()).length
    console.log(`${liste.length} phrases fixes · ${traduites} traduites en fon par des personnes (${Math.round(traduites / liste.length * 100)} %)`)
    if (manque.length) {
        console.error(`${manque.length} phrase(s) absente(s) de web/fon.json : lance node outils/phrases_fon.mjs\n- ${manque.slice(0, 5).join("\n- ")}`)
        process.exit(1)
    }
    process.exit(0)
}

if (arg === "--importer") {
    const fichier = process.argv[3]
    if (!fichier) { console.error("Donne le fichier CSV rempli : node outils/phrases_fon.mjs --importer data/fon_a_traduire.csv"); process.exit(1) }
    const [entete, ...lignes] = lireCsv(readFileSync(fichier, "utf8"))
    const iFr = entete.indexOf("phrase_fr"), iFon = entete.indexOf("fon")
    if (iFr < 0 || iFon < 0) { console.error("Colonnes attendues : phrase_fr et fon"); process.exit(1) }
    let n = 0, inconnues = 0
    for (const l of lignes) {
        const fr = l[iFr], f = (l[iFon] || "").trim()
        if (!f) continue
        if (!liste.includes(fr)) { inconnues++; continue }
        if (fon.phrases[fr] !== f) { fon.phrases[fr] = f; n++ }
    }
    console.log(`${n} traduction(s) importée(s)${inconnues ? ` · ${inconnues} ligne(s) ignorée(s) : phrase française inconnue (modifiée depuis ?)` : ""}`)
}

// fon.json : toutes les phrases, dans l'ordre de la liste ; les traductions déjà faites sont gardées.
// Une phrase qui n'existe plus dans KORA est gardée à part si elle était traduite (rien n'est perdu).
const phrases = Object.fromEntries(liste.map((p) => [p, fon.phrases[p] || ""]))
const anciennes = { ...(fon._anciennes || {}) }
for (const [fr, f] of Object.entries(fon.phrases)) if (!(fr in phrases) && f.trim()) anciennes[fr] = f
const sortie = { _a_lire: fon._a_lire, phrases }
if (Object.keys(anciennes).length) sortie._anciennes = anciennes
writeFileSync(FON, `${JSON.stringify(sortie, null, 1)}\n`)

// Le fichier pour les traducteurs (s'ouvre dans un tableur)
writeFileSync(CSV, "﻿" + ["phrase_fr,fon,relu_par", ...liste.map((p) => `${champCsv(p)},${champCsv(phrases[p])},`)].join("\n") + "\n")
const traduites = liste.filter((p) => phrases[p].trim()).length
console.log(`web/fon.json : ${liste.length} phrases, ${traduites} traduites · data/fon_a_traduire.csv écrit (à remplir, colonne « fon »)`)
