// Le « cerveau renforcé » (lot 4) : un petit modèle neuronal (l'élève, distillé d'AfroXLMR-large)
// qui tourne dans le téléphone, sur le processeur, avec Transformers.js et ONNX Runtime.
//
// - Il n'est PAS dans l'appli : il pèse plusieurs dizaines de Mo. Il se télécharge à la demande,
//   seulement si l'utilisateur appuie sur le bouton (accord), et seulement en Wi-Fi.
// - Le moteur lui-même (Transformers.js + ONNX Runtime en WebAssembly) vient avec lui : l'appli de
//   base ne grossit pas.
// - Chaque fichier est vérifié par son empreinte SHA-256, puis le cerveau passe un autotest avant
//   d'être gardé. S'il rate, s'il ne se charge pas ou s'il répond trop lentement, KORA-lite reprend
//   la main : KORA-lite reste toujours le repli.
// - Le manifeste (cerveau.json) porte « adopte » : il ne vaut true que si l'élève a battu KORA-lite
//   sur les vrais messages (lite/distillation/eleve.py). Un cerveau non adopté n'est jamais proposé.
//
// Tout est injectable (réseau, stockage, connexion, moteur) : tests/cerveau_fort.mjs teste chaque cas
// sans navigateur ; tests/cerveau_navigateur.mjs fait tourner le vrai moteur dans Chromium.

import { enWifi, sha256 } from "./maj-modele.js"

export const FORMAT_CERVEAU = 1
export const TAILLE_MAX = 80 * 1000 * 1000 // garde-fou : jamais plus de 80 Mo, quoi que dise le manifeste
export const DELAI_ANALYSE = 1500 // ms : au-delà, KORA-lite répond seul

const ARNAQUE = "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp"
const NORMAL = "Bonjour maman, je passe ce soir pour le repas. Bisous"

/** Stockage des fichiers binaires dans le Cache du navigateur ; petites infos dans localStorage. */
export function stockageCerveau(nom = "kora-cerveau") {
    return {
        async lire(cle) { const r = await (await caches.open(nom)).match(`/${cle}`); return r ? r.arrayBuffer() : null },
        async ecrire(cle, octets) { await (await caches.open(nom)).put(`/${cle}`, new Response(octets)) },
        async effacerTout(prefixe = "") {
            const c = await caches.open(nom)
            for (const req of await c.keys()) if (new URL(req.url).pathname.startsWith(`/${prefixe}`)) await c.delete(req)
        },
        info(cle, valeur) {
            try {
                if (valeur === undefined) return localStorage.getItem(`kora-cerveau-${cle}`)
                if (valeur === null) localStorage.removeItem(`kora-cerveau-${cle}`)
                else localStorage.setItem(`kora-cerveau-${cle}`, valeur)
            } catch (_) { return null }
        },
    }
}

/** Vérifie qu'un manifeste est lisible par cette version de KORA ; lève une erreur sinon. */
export function verifierManifeste(m, categoriesAttendues) {
    if (!m || m.nom !== "KORA-eleve" || !m.version) throw new Error("manifeste incomplet")
    if (m.format !== FORMAT_CERVEAU) throw new Error(`format ${m.format} non pris en charge`)
    if (m.adopte !== true) throw new Error("non adopté : il ne bat pas KORA-lite sur les vrais messages")
    if (categoriesAttendues && JSON.stringify(m.categories) !== JSON.stringify(categoriesAttendues)) throw new Error("catégories différentes")
    if (!Array.isArray(m.fichiers) || !m.fichiers.length || !m.moteur?.js || !m.moteur?.mjs || !m.moteur?.wasm) throw new Error("liste de fichiers incomplète")
    for (const f of m.fichiers) if (!f.chemin || !/^[a-z0-9_./-]+$/i.test(f.chemin) || f.chemin.includes("..") || !/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error(`fichier invalide : ${f.chemin}`)
    const total = m.fichiers.reduce((s, f) => s + (f.taille || 0), 0)
    if (!(total > 0) || total > TAILLE_MAX) throw new Error(`taille ${total} refusée`)
    return total
}

/** Lit le manifeste en ligne, sans rien télécharger d'autre : pour afficher la taille avant l'accord. */
export async function consulterCerveau({ adresse, fetch: f = fetch, categories }) {
    if (!adresse) return null
    const r = await f(`${adresse}cerveau.json`, { cache: "no-store" })
    if (!r.ok) throw new Error(`manifeste : HTTP ${r.status}`)
    const m = await r.json()
    const taille = verifierManifeste(m, categories)
    return { version: m.version, taille, mesures: m.mesures || null }
}

/** Démarre le vrai moteur (Transformers.js) à partir des fichiers stockés. Renvoie { probas(texte) }. */
export async function demarrerMoteur(m, lireFichier) {
    const urls = []
    const url = async (chemin, type) => {
        const o = await lireFichier(chemin)
        if (!o) throw new Error(`fichier absent : ${chemin}`)
        const u = URL.createObjectURL(new Blob([o], { type }))
        urls.push(u)
        return u
    }
    const T = await import(/* @vite-ignore */ await url(m.moteur.js, "text/javascript"))
    const { env } = T
    env.allowLocalModels = false
    env.allowRemoteModels = true
    env.useBrowserCache = false
    env.remoteHost = "https://cerveau.kora/"
    env.remotePathTemplate = "{model}/"
    // tout ce que Transformers.js demande est servi depuis le stockage : aucune requête réseau
    env.fetch = async (adresse) => {
        const chemin = new URL(String(adresse)).pathname.replace(/^\/eleve\//, "")
        const o = await lireFichier(chemin)
        return o ? new Response(o, { status: 200, headers: { "content-length": String(o.byteLength) } }) : new Response(null, { status: 404 })
    }
    env.backends.onnx.wasm.wasmPaths = { mjs: await url(m.moteur.mjs, "text/javascript"), wasm: await url(m.moteur.wasm, "application/wasm") }
    env.backends.onnx.wasm.numThreads = 1
    env.backends.onnx.wasm.proxy = false
    const tok = await T.AutoTokenizer.from_pretrained("eleve")
    const modele = await T.AutoModelForSequenceClassification.from_pretrained("eleve", { dtype: "q8", device: "wasm" })
    const longueur = m.longueur_max || 128
    return {
        async probas(texte) {
            const x = await tok(String(texte), { truncation: true, max_length: longueur })
            const z = Array.from((await modele(x)).logits.data)
            const max = Math.max(...z)
            const e = z.map((v) => Math.exp(v - max))
            const s = e.reduce((a, b) => a + b, 0)
            const p = {}
            m.categories.forEach((c, i) => (p[c] = e[i] / s))
            return p
        },
        liberer() { urls.forEach((u) => URL.revokeObjectURL(u)) },
    }
}

/** Autotest : une arnaque évidente doit dépasser le seuil « arnaque », un message normal rester sous « suspect ». */
export async function autotest(cerveau, seuils) {
    const a = await cerveau.probas(ARNAQUE), n = await cerveau.probas(NORMAL)
    if (!(1 - a.legitime >= seuils.arnaque) || !(1 - n.legitime < seuils.suspect)) throw new Error("autotest raté")
}

/**
 * Télécharge, vérifie et met à l'essai le cerveau. Renvoie un état :
 * "indisponible" | "pas-d-accord" | "pas-wifi" | "deja" | "installe" | "refuse : <raison>".
 * Rien n'est gardé tant que tout n'est pas vérifié ; en cas d'échec, l'ancien cerveau (s'il y en a un) reste.
 */
export async function installerCerveau({ adresse, accord, fetch: f = fetch, stockage, connexion, forcer = false,
    categories, seuils, progression = () => {}, demarrer = demarrerMoteur }) {
    if (!adresse) return "indisponible"
    if (accord !== true) return "pas-d-accord"
    if (!forcer && !enWifi(connexion)) return "pas-wifi"
    let m
    try {
        const r = await f(`${adresse}cerveau.json`, { cache: "no-store" })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        m = await r.json()
        verifierManifeste(m, categories)
    } catch (e) {
        return `refuse : ${e.message}`
    }
    if (stockage.info("actuel") === m.version) return "deja"
    const dossier = `v${m.version}/`
    try {
        const total = m.fichiers.reduce((s, x) => s + x.taille, 0)
        let fait = 0
        for (const x of m.fichiers) {
            const r = await f(`${adresse}${x.chemin}`)
            if (!r.ok) throw new Error(`${x.chemin} : HTTP ${r.status}`)
            const o = await r.arrayBuffer()
            if (o.byteLength !== x.taille) throw new Error(`${x.chemin} : taille ${o.byteLength} au lieu de ${x.taille}`)
            if (await sha256(new Uint8Array(o)) !== x.sha256) throw new Error(`${x.chemin} : empreinte SHA-256 fausse`)
            await stockage.ecrire(dossier + x.chemin, o)
            fait += x.taille
            progression(fait, total)
        }
        await stockage.ecrire(dossier + "cerveau.json", new TextEncoder().encode(JSON.stringify(m)).buffer)
        const cerveau = await demarrer(m, (chemin) => stockage.lire(dossier + chemin))
        await autotest(cerveau, seuils)
        cerveau.liberer?.()
    } catch (e) {
        await stockage.effacerTout(dossier)
        return `refuse : ${e.message}`
    }
    const ancien = stockage.info("actuel")
    stockage.info("actuel", m.version)
    if (ancien && ancien !== m.version) await stockage.effacerTout(`v${ancien}/`)
    return "installe"
}

/** Charge le cerveau installé, ou null (KORA-lite seul). Un cerveau qui ne démarre plus est oublié. */
export async function chargerCerveau({ stockage, demarrer = demarrerMoteur, journal = () => {} }) {
    const version = stockage.info("actuel")
    if (!version) return null
    const dossier = `v${version}/`
    try {
        const brut = await stockage.lire(dossier + "cerveau.json")
        if (!brut) throw new Error("manifeste absent")
        const m = JSON.parse(new TextDecoder().decode(brut))
        verifierManifeste(m)
        const cerveau = await demarrer(m, (chemin) => stockage.lire(dossier + chemin))
        return { version, mesures: m.mesures || null, poids: m.poids_cerveau ?? 1,
            taille: m.fichiers.reduce((s, x) => s + x.taille, 0), probas: (t) => cerveau.probas(t) }
    } catch (e) {
        journal(`cerveau renforcé ${version} inutilisable (${e.message}) : retour à KORA-lite`)
        stockage.info("actuel", null)
        await stockage.effacerTout(dossier)
        return null
    }
}

/** Retire le cerveau : KORA-lite seul, place libérée. */
export async function retirerCerveau({ stockage }) {
    stockage.info("actuel", null)
    await stockage.effacerTout("")
}

/** Probabilités du cerveau, ou null s'il est absent, en panne ou trop lent (KORA-lite répond alors seul). */
export async function probasRenforcees(cerveau, texte, delai = DELAI_ANALYSE) {
    if (!cerveau) return null
    let minuterie
    try {
        return await Promise.race([
            cerveau.probas(texte),
            new Promise((ok) => { minuterie = setTimeout(() => ok(null), delai) }),
        ])
    } catch (_) {
        return null
    } finally {
        clearTimeout(minuterie)
    }
}
