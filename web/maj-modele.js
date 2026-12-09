// Mises à jour du modèle KORA-lite, sans mettre à jour l'appli.
//
// - Au plus une vérification par semaine, seulement en Wi-Fi (ou sur un ordinateur), en tâche de fond.
// - KORA lit le manifeste modele.json (version, format, empreinte SHA-256, taille), télécharge le modèle
//   s'il est plus récent, vérifie son empreinte, puis le met à l'essai (autotest) avant de le garder.
// - Le nouveau modèle sert au démarrage suivant. L'ancien est gardé : si le nouveau ne se charge pas ou
//   rate l'autotest, KORA revient tout seul à l'ancien, puis au modèle livré avec l'appli.
// - Le modèle livré avec l'appli reste toujours le dernier recours, et il gagne s'il est plus récent.
//
// Tout est injectable (réseau, stockage, date, connexion) : tests/maj_modele.mjs teste chaque cas sans navigateur.

import { Kora } from "./kora-engine.js"

export const FORMAT_MODELE = 1 // à augmenter si kora-engine.js ne sait plus lire les anciens modèles (et inversement)
export const JOUR = 24 * 3600 * 1000
export const SEMAINE = 7 * JOUR

export function plusRecente(a, b) { // "1.0.10" > "1.0.9"
    const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
    return false
}

export async function sha256(texte) {
    const octets = typeof texte === "string" ? new TextEncoder().encode(texte) : texte
    const h = await crypto.subtle.digest("SHA-256", octets)
    return [...new Uint8Array(h)].map((o) => o.toString(16).padStart(2, "0")).join("")
}

// L'autotest : un modèle qui ne reconnaît plus une arnaque évidente, ou qui alerte sur un vrai
// message de dépôt, n'est jamais utilisé.
const ARNAQUE = "Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp"
const NORMAL = "Bonjour maman, je passe ce soir pour le repas. Bisous"

/** Construit le moteur si le modèle est complet, compatible et passe l'autotest ; sinon lève une erreur. */
export function essayerModele(m, categoriesAttendues) {
    if (!m || m.nom !== "KORA-lite" || !m.version || !m.features || !Object.keys(m.features).length) throw new Error("modèle incomplet")
    if (categoriesAttendues && JSON.stringify(m.categories) !== JSON.stringify(categoriesAttendues)) throw new Error("catégories différentes")
    const kora = new Kora(m)
    const a = kora.analyserComplet(ARNAQUE, {}), n = kora.analyserComplet(NORMAL, {})
    if (!(a.risque >= m.seuils.arnaque) || !(n.risque < m.seuils.suspect)) throw new Error("autotest raté")
    return kora
}

/** Stockage du navigateur : le Cache (assez grand pour 500 Ko) et localStorage pour les petites infos. */
export function stockageNavigateur(nom = "kora-modele") {
    return {
        async lire(cle) { const r = await (await caches.open(nom)).match(`/${cle}`); return r ? r.text() : null },
        async ecrire(cle, texte) { await (await caches.open(nom)).put(`/${cle}`, new Response(texte)) },
        async effacer(cle) { await (await caches.open(nom)).delete(`/${cle}`) },
        info(cle, valeur) {
            try { if (valeur === undefined) return localStorage.getItem(`kora-modele-${cle}`); localStorage.setItem(`kora-modele-${cle}`, valeur) } catch (_) { return null }
        },
    }
}

/** Le modèle à utiliser : le téléchargé (« actuel »), sinon le « précédent », sinon celui de l'appli.
 *  Renvoie { kora, modele, origine } ; origine = "telecharge" | "precedent" | "appli". */
export async function chargerModele({ fetch: f = fetch, stockage, journal = () => {} }) {
    const r = await f("kora_lite.json")
    if (!r.ok) throw new Error(`modèle de l'appli : ${r.status}`)
    const livre = await r.json()
    for (const cle of ["actuel", "precedent"]) {
        let texte = null
        try { texte = stockage && await stockage.lire(cle) } catch (_) {}
        if (!texte) continue
        try {
            const { sha, json } = JSON.parse(texte)
            if (await sha256(json) !== sha) throw new Error("empreinte différente")
            const m = JSON.parse(json)
            if (!plusRecente(m.version, livre.version)) { journal(`modèle ${cle} (${m.version}) pas plus récent que celui de l'appli`); continue }
            const kora = essayerModele(m, livre.categories)
            return { kora, modele: m, origine: cle === "actuel" ? "telecharge" : "precedent" }
        } catch (e) {
            // modèle abîmé ou raté : on l'efface et on passe au suivant (retour automatique à l'ancien)
            journal(`modèle ${cle} écarté : ${e.message}`)
            try { await stockage.effacer(cle) } catch (_) {}
        }
    }
    return { kora: essayerModele(livre), modele: livre, origine: "appli" }
}

/** En Wi-Fi ? Sans information (ordinateur, iPhone), on considère que oui, sauf « économie de données ». */
export function enWifi(connexion = globalThis.navigator?.connection) {
    if (!connexion) return true
    if (connexion.saveData) return false
    return !connexion.type || connexion.type === "wifi" || connexion.type === "ethernet"
}

/** Vérifie (au plus une fois par semaine) et installe un modèle plus récent pour le prochain démarrage.
 *  Renvoie un état : "recent" | "pas-wifi" | "a-jour" | "installe" | "refuse : …". Ne lève jamais d'erreur. */
export async function verifierMiseAJour({ adresse, versionUtilisee, categories, stockage, fetch: f = fetch,
    maintenant = Date.now(), connexion = globalThis.navigator?.connection, forcer = false }) {
    // un refus (réseau coupé, fichiers en cours de publication…) : on réessaie demain, pas dans une semaine
    const retenterDemain = () => { try { stockage.info("verifie", String(maintenant - SEMAINE + JOUR)) } catch (_) {} }
    const refus = (raison) => { retenterDemain(); return `refuse : ${raison}` }
    try {
        if (!adresse) return "desactive"
        const dernier = Number(stockage.info("verifie") || 0)
        if (!forcer && maintenant - dernier < SEMAINE) return "recent"
        if (!enWifi(connexion)) return "pas-wifi"
        const base = adresse.endsWith("/") ? adresse : `${adresse}/`
        const rm = await f(`${base}modele.json`, { cache: "no-store" })
        if (!rm.ok) throw new Error(`manifeste ${rm.status}`)
        const man = await rm.json()
        if (man.nom !== "KORA-lite" || man.format !== FORMAT_MODELE) return refus("format inconnu")
        if (!plusRecente(man.version, versionUtilisee)) { stockage.info("verifie", String(maintenant)); return "a-jour" }
        if (!/^[0-9a-f]{64}$/.test(man.sha256 || "")) return refus("empreinte absente")
        const r = await f(new URL(man.fichier || "kora_lite.json", base).href, { cache: "no-store" })
        if (!r.ok) throw new Error(`modèle ${r.status}`)
        const json = await r.text()
        if (await sha256(json) !== man.sha256) return refus("empreinte différente")
        const m = JSON.parse(json)
        if (m.version !== man.version) return refus("version différente du manifeste")
        essayerModele(m, categories)
        // l'actuel devient le précédent (le retour en arrière), le nouveau devient l'actuel
        const actuel = await stockage.lire("actuel")
        if (actuel) await stockage.ecrire("precedent", actuel)
        await stockage.ecrire("actuel", JSON.stringify({ sha: man.sha256, json }))
        stockage.info("verifie", String(maintenant))
        return "installe"
    } catch (e) {
        retenterDemain()
        return `refuse : ${e.message}`
    }
}
