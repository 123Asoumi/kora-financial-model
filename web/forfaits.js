// Les forfaits IA de GT5 (« les forfaits Internet, mais pour l'IA ») : la grille des pass, le solde,
// le décompte des messages et les alertes.
//
// Source de la grille : « Vérification des pass Pro et Premium » (14/12/2026), grille par modèle,
// identique à la page Pass du site GT5 (branche claude/site-gt5, site-v2/pass.html).
//
// MAQUETTE : les pass sont gardés dans le téléphone (localStorage) par creerReserveLocale().
// Ce n'est PAS sûr pour de vrais paiements (on peut modifier son téléphone) : la vraie réserve sera
// une base Supabase côté serveur, avec activation du pass par la notification de paiement Chariow
// vérifiée par sa signature. Elle devra offrir les mêmes fonctions (etat, acheter, consommer) :
// le reste de l'appli n'aura pas à changer.

// Une réponse est plafonnée (règle 1) : 800 jetons sur Opus 5.5, 500 sur les autres, réflexion comprise.
// Une « réponse longue » double le plafond et compte pour 2 messages.
export const MODELES_PASS = {
    "claude-opus-5-5": { famille: "pro", quota: "opus", jetons: 800 },
    "gemini-4-argon": { famille: "pro", quota: "gemini", jetons: 500 },
    "claude-fable-5-2": { famille: "premium", quota: "premium", jetons: 500 },
    "gpt-6.3-astra": { famille: "premium", quota: "premium", jetons: 500 },
}
// Le débit réduit : un modèle léger gratuit, en usage raisonnable, quand le pass est fini.
export const DEBIT_REDUIT = { id: "claude-haiku-5-5", nom: "Débit réduit", parJour: 30 }

// heures de validité, puis messages : Opus 5.5, Gemini 4 Argon, Premium (Fable 5.2 ou GPT-6.3 Astra)
const GRILLE = [
    [100, 24, 3, 5, 2], [200, 24, 6, 10, 5], [300, 24, 9, 15, 7], [500, 24, 16, 25, 12],
    [1000, 72, 33, 50, 25], [2000, 168, 70, 100, 50],
    [3000, 360, 105, 150, 75], [5000, 720, 180, 250, 125],
    [10000, 720, 360, 500, 250],
]
// les catégories du menu forfaits, comme chez MTN et Moov
export const CATEGORIES = [["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"], ["maxi", "Maxi"]]
const categorie = (heures, prix) => (prix >= 10000 ? "maxi" : heures <= 24 ? "jour" : heures <= 168 ? "semaine" : "mois")
export const PASS = GRILLE.map(([prix, heures, opus, gemini, premium]) => ({
    id: `p${prix}`, prix, heures, categorie: categorie(heures, prix), quotas: { opus, gemini, premium },
}))
export const FAMILLES = {
    pro: { nom: "Pro", modeles: "Claude Opus 5.5 ou Gemini 4 Argon" },
    premium: { nom: "Premium", modeles: "Claude Fable 5.2 ou GPT-6.3 Astra" },
}
export const SEUILS_ALERTE = [0.5, 0.8, 1]

export const francs = (n) => `${n.toLocaleString("fr-FR")} F`
export function duree(heures) {
    if (heures <= 24) return "24 h"
    const j = Math.round(heures / 24)
    return `${j} jours`
}
/** Ce que donne un pass, en mots : « 16 messages Opus 5.5 ou 25 messages Gemini 4 Argon ». */
export function contenu(pass, famille) {
    const q = pass.quotas
    return famille === "pro" ? `${q.opus} messages Opus 5.5 ou ${q.gemini} messages Gemini 4 Argon` : `${q.premium} messages Premium`
}
/** Combien de messages coûte une demande : 1, ou 2 pour une réponse longue. */
export const coutDemande = (longue) => (longue ? 2 : 1)
export const plafondJetons = (modele, longue) => (MODELES_PASS[modele]?.jetons || 500) * (longue ? 2 : 1)

// ---------------------------------------------------------------------------
// La réserve de maquette, dans le téléphone
// ---------------------------------------------------------------------------
export function creerReserveLocale({ cle = "kora-gt5-pass", maintenant = () => Date.now() } = {}) {
    const lire = () => { try { return JSON.parse(localStorage.getItem(cle) || "{}") } catch (_) { return {} } }
    const ecrire = (d) => { try { localStorage.setItem(cle, JSON.stringify(d)) } catch (_) { /* stockage plein ou interdit */ } }
    const donnees = () => ({ passes: [], debit: {}, ...lire() })
    const actifs = (d) => d.passes.filter((p) => p.expire > maintenant() && p.utilise < 1 - 1e-9)

    /** Messages restants pour un modèle, tous pass actifs de sa famille confondus. */
    function restant(d, modele) {
        const m = MODELES_PASS[modele]
        if (!m) return 0
        return actifs(d).filter((p) => p.famille === m.famille)
            .reduce((n, p) => n + Math.floor((1 - p.utilise) * p.quotas[m.quota] + 1e-6), 0)
    }
    function resume(d) {
        const passes = actifs(d).sort((a, b) => a.expire - b.expire)
        const parModele = Object.fromEntries(Object.keys(MODELES_PASS).map((id) => [id, restant(d, id)]))
        const jour = new Date(maintenant()).toDateString()
        return {
            passes, parModele,
            aDejaEuUnPass: d.passes.length > 0,
            debitRestant: d.passes.length ? DEBIT_REDUIT.parJour - (d.debit[jour] || 0) : 0,
        }
    }

    return {
        demo: true,
        async etat() { return resume(donnees()) },
        /** Active un pass payé. En maquette, appelé après le paiement de démonstration. */
        async acheter({ passId, famille }) {
            const modele = PASS.find((p) => p.id === passId)
            if (!modele || !FAMILLES[famille]) throw new Error("pass inconnu")
            const d = donnees()
            const debut = maintenant()
            const q = famille === "pro" ? { opus: modele.quotas.opus, gemini: modele.quotas.gemini } : { premium: modele.quotas.premium }
            const pass = { id: `${passId}-${debut}`, famille, prix: modele.prix, achete: debut,
                expire: debut + modele.heures * 3600e3, quotas: q, utilise: 0, alertes: [] }
            d.passes.push(pass)
            ecrire(d)
            return pass
        },
        /** Décompte une demande sur le pass qui expire le plus tôt. Rend { ok, alerte, restant }. */
        async consommer(modele, messages = 1) {
            const d = donnees()
            if (modele === DEBIT_REDUIT.id) {
                const jour = new Date(maintenant()).toDateString()
                if (!d.passes.length || (d.debit[jour] || 0) >= DEBIT_REDUIT.parJour) return { ok: false }
                d.debit = { [jour]: (d.debit[jour] || 0) + 1 } // on ne garde que le jour en cours
                ecrire(d)
                return { ok: true, restant: DEBIT_REDUIT.parJour - d.debit[jour] }
            }
            const m = MODELES_PASS[modele]
            if (!m || restant(d, modele) < messages) return { ok: false, restant: restant(d, modele) }
            let reste = messages, alerte = null
            for (const p of actifs(d).filter((x) => x.famille === m.famille).sort((a, b) => a.expire - b.expire)) {
                while (reste > 0 && Math.floor((1 - p.utilise) * p.quotas[m.quota] + 1e-6) >= 1) {
                    p.utilise = Math.min(1, p.utilise + 1 / p.quotas[m.quota])
                    reste--
                }
                // plus un seul message entier sur aucun modèle du pass : il est épuisé (pas de reste fantôme)
                if (Object.values(p.quotas).every((q) => Math.floor((1 - p.utilise) * q + 1e-6) < 1)) p.utilise = 1
                // alertes à 50 %, 80 % et 100 % : une seule fois par seuil et par pass
                for (const s of SEUILS_ALERTE) {
                    if (p.utilise >= s - 1e-6 && !p.alertes.includes(s)) { p.alertes.push(s); alerte = { seuil: s, pass: p } }
                }
                if (!reste) break
            }
            ecrire(d)
            return { ok: true, alerte, restant: restant(d, modele) }
        },
        /** Remet la maquette à zéro (Paramètres, « Effacer mes données »). */
        async effacer() { try { localStorage.removeItem(cle) } catch (_) { /* rien */ } },
    }
}
