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

/** Numéro béninois (10 chiffres depuis 2024, commence par 01) -> « +22901XXXXXXXX », sinon null. */
export function normaliserTelephone(saisie) {
    const c = String(saisie || "").replace(/\D/g, "")
    if (/^22901\d{8}$/.test(c)) return `+${c}`
    if (/^01\d{8}$/.test(c)) return `+229${c}`
    return null
}
/** « +22901971234 56 » -> « +229 01 97 12 34 56 » */
export function afficherTelephone(tel) {
    const c = String(tel || "").replace(/\D/g, "").replace(/^229/, "")
    return c.length === 10 ? `+229 ${c.replace(/(\d{2})(?=\d)/g, "$1 ")}` : String(tel || "")
}
// Le temps laissé pour valider le paiement sur le téléphone (comme le serveur : achats.limite_paiement)
export const DELAI_PAIEMENT = 10 * 60e3
// Maquette : le code « reçu par SMS » est toujours celui-ci (aucun SMS n'est envoyé)
export const CODE_DEMO = "123456"
const nouvelId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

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
        const passes = actifs(d).sort((a, b) => a.expire - b.expire).map((p) => ({
            ...p, restant: Object.fromEntries(Object.entries(p.quotas).map(([q, n]) => [q, Math.floor((1 - p.utilise) * n + 1e-6)])),
        }))
        const parModele = Object.fromEntries(Object.keys(MODELES_PASS).map((id) => [id, restant(d, id)]))
        const jour = new Date(maintenant()).toDateString()
        return {
            passes, parModele,
            aDejaEuUnPass: d.passes.length > 0,
            debitRestant: d.passes.length ? DEBIT_REDUIT.parJour - (d.debit[jour] || 0) : 0,
        }
    }

    // les notifications du serveur (étape 5, alertes), imitées : même forme que la table notifications
    const ecouteurs = new Set()
    function notifier(d, type, texte, donnees = {}) {
        const n = { id: nouvelId(), type, texte, donnees, lu: false, cree: maintenant() }
        d.notifs = [n, ...(d.notifs || [])].slice(0, 50)
        return n
    }
    const diffuser = (liste) => liste.forEach((n) => ecouteurs.forEach((f) => { try { f(n) } catch (_) { /* écouteur fautif */ } }))
    const texteActif = (pass) => {
        const modele = PASS.find((x) => x.prix === pass.prix)
        return `Ton Pass ${FAMILLES[pass.famille].nom} ${francs(pass.prix)} est actif : ${contenu(modele, pass.famille)}.`
    }

    return {
        demo: true,
        async etat() { return resume(donnees()) },

        // --- le compte (maquette : aucun SMS, le code est CODE_DEMO) ---
        async compte() {
            const c = donnees().compte
            return c ? { connecte: true, telephone: c.telephone } : { connecte: false }
        },
        async envoyerCode(telephone) {
            if (!normaliserTelephone(telephone)) throw new Error("Numéro invalide")
            return { demo: true }
        },
        async verifierCode(telephone, code) {
            const tel = normaliserTelephone(telephone)
            if (!tel) throw new Error("Numéro invalide")
            if (String(code).trim() !== CODE_DEMO) throw new Error("Code incorrect")
            const d = donnees()
            d.compte = { telephone: tel }
            ecrire(d)
            return { connecte: true, telephone: tel }
        },
        async deconnecter() { const d = donnees(); delete d.compte; ecrire(d) },
        jeton: async () => null,

        // --- le paiement (étapes 3 et 4) : un achat « en attente », puis la réponse de l'opérateur ---
        async payer({ passId, famille, proche }) {
            const d = donnees()
            if (!d.compte) throw new Error("Connecte-toi d'abord")
            if (!PASS.find((p) => p.id === passId) || !FAMILLES[famille]) throw new Error("pass inconnu")
            const beneficiaire = proche ? normaliserTelephone(proche) : null
            if (proche && !beneficiaire) throw new Error("Numéro du proche invalide")
            if (beneficiaire && beneficiaire === d.compte.telephone) throw new Error("C'est ton propre numéro : choisis « Pour moi »")
            const a = { id: nouvelId(), passId, famille, proche: beneficiaire, statut: "en_attente", cree: maintenant(), limite: maintenant() + DELAI_PAIEMENT }
            d.achats = [a, ...(d.achats || [])].slice(0, 20)
            ecrire(d)
            return { achatId: a.id, url: null }
        },
        async statutAchat(id) {
            const a = (donnees().achats || []).find((x) => x.id === id)
            return a ? { statut: a.statut, limite: a.limite, pass: a.pass || null, proche: a.proche } : { statut: "inconnu" }
        },
        /** Maquette seulement : ce que répondrait l'opérateur (« paye », « echoue », « delai »). */
        async simuler(id, issue) {
            const d = donnees()
            const a = (d.achats || []).find((x) => x.id === id)
            if (!a || a.statut !== "en_attente") return
            const nouvelles = []
            if (issue === "delai") a.limite = maintenant() - 1
            else if (issue === "echoue") {
                a.statut = "echoue"
                nouvelles.push(notifier(d, "paiement_echoue", "Le paiement n'a pas abouti. Rien n'a été débité. Tu peux réessayer quand tu veux."))
            } else if (issue === "paye") {
                a.statut = "paye"
                const modele = PASS.find((p) => p.id === a.passId)
                if (a.proche) {
                    nouvelles.push(notifier(d, "pass_offert", `Tu as offert un Pass ${FAMILLES[a.famille].nom} ${francs(modele.prix)} au ${afficherTelephone(a.proche)}. Il le retrouve dans KORA.`))
                } else {
                    ecrire(d)
                    a.pass = await this.acheter({ passId: a.passId, famille: a.famille })
                    const d2 = donnees()
                    d2.achats = d2.achats.map((x) => (x.id === a.id ? a : x))
                    nouvelles.push(notifier(d2, "pass_actif", texteActif(a.pass), { pass_id: a.pass.id }))
                    ecrire(d2)
                    return diffuser(nouvelles)
                }
            }
            ecrire(d)
            diffuser(nouvelles)
        },

        // --- les notifications ---
        async notifications() { return donnees().notifs || [] },
        async marquerLues() {
            const d = donnees()
            ;(d.notifs || []).forEach((n) => { n.lu = true })
            ecrire(d)
        },
        ecouter(f) { ecouteurs.add(f); return () => ecouteurs.delete(f) },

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
            const nouvelles = []
            for (const p of actifs(d).filter((x) => x.famille === m.famille).sort((a, b) => a.expire - b.expire)) {
                while (reste > 0 && Math.floor((1 - p.utilise) * p.quotas[m.quota] + 1e-6) >= 1) {
                    p.utilise = Math.min(1, p.utilise + 1 / p.quotas[m.quota])
                    reste--
                }
                // plus un seul message entier sur aucun modèle du pass : il est épuisé (pas de reste fantôme)
                if (Object.values(p.quotas).every((q) => Math.floor((1 - p.utilise) * q + 1e-6) < 1)) p.utilise = 1
                // alertes à 50 %, 80 % et 100 % : une seule fois par seuil et par pass
                for (const s of SEUILS_ALERTE) {
                    if (p.utilise >= s - 1e-6 && !p.alertes.includes(s)) {
                        p.alertes.push(s)
                        alerte = { seuil: s, pass: p }
                        const nom = `Pass ${FAMILLES[p.famille].nom} ${francs(p.prix)}`
                        nouvelles.push(notifier(d, s >= 1 ? "pass_epuise" : s >= 0.8 ? "alerte_80" : "alerte_50",
                            s >= 1 ? `Ton ${nom} est épuisé. Tu peux en reprendre un, ou continuer en débit réduit gratuit.`
                                : `Tu as utilisé ${Math.round(s * 100)} % de ton ${nom}.`, { pass_id: p.id }))
                    }
                }
                if (!reste) break
            }
            ecrire(d)
            diffuser(nouvelles)
            return { ok: true, alerte, restant: restant(d, modele) }
        },
        /** Remet la maquette à zéro (Paramètres, « Effacer mes données »). */
        async effacer() { try { localStorage.removeItem(cle) } catch (_) { /* rien */ } },
    }
}

// ---------------------------------------------------------------------------
// La vraie réserve : Supabase (docs/gt5-pass/GT5-moteur-des-pass.pdf). Mêmes fonctions que la maquette.
// Ici, le téléphone ne compte rien : il lit son solde (mon_solde), demande un paiement (creer-paiement)
// et écoute ses notifications. Le décompte se fait sur le serveur (le Space réserve puis confirme).
// Seule la clé PUBLIQUE (anon) de Supabase est utilisée ici : la RLS ne laisse lire que ses propres lignes.
// ---------------------------------------------------------------------------
const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"

export async function creerReserveSupabase({ url, cle, charger = () => import(SUPABASE_JS) }) {
    const { createClient } = await charger()
    const sb = createClient(url, cle, { auth: { persistSession: true, autoRefreshToken: true } })
    const ecouteurs = new Set()
    let canal = null
    const versNotif = (n) => ({ id: n.id, type: n.type, texte: n.texte, donnees: n.donnees || {}, lu: n.lu, cree: Date.parse(n.cree_le) })

    async function utilisateur() { return (await sb.auth.getSession()).data.session?.user || null }
    // une seule écoute en direct des notifications du compte connecté (étape 5, alertes)
    async function brancher() {
        const u = await utilisateur()
        if (canal) { sb.removeChannel(canal); canal = null }
        if (!u) return
        canal = sb.channel(`notifs-${u.id}`)
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `utilisateur=eq.${u.id}` },
                (ev) => ecouteurs.forEach((f) => { try { f(versNotif(ev.new)) } catch (_) { /* écouteur fautif */ } }))
            .subscribe()
    }
    sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") brancher() })
    brancher()

    return {
        demo: false,
        async etat() {
            if (!(await utilisateur())) return { passes: [], parModele: {}, aDejaEuUnPass: false, debitRestant: 0 }
            const { data, error } = await sb.rpc("mon_solde")
            if (error) throw error
            return { ...data, passes: data.passes.map((p) => ({ ...p, expire: Date.parse(p.expire) })) }
        },
        async compte() {
            const u = await utilisateur()
            return u ? { connecte: true, telephone: u.phone ? `+${u.phone}` : u.email } : { connecte: false }
        },
        async envoyerCode(telephone) {
            const tel = normaliserTelephone(telephone)
            if (!tel) throw new Error("Numéro invalide")
            const { error } = await sb.auth.signInWithOtp({ phone: tel })
            if (error) throw error
            return { demo: false }
        },
        async verifierCode(telephone, code) {
            const { data, error } = await sb.auth.verifyOtp({ phone: normaliserTelephone(telephone), token: String(code).trim(), type: "sms" })
            if (error) throw new Error("Code incorrect ou expiré")
            return { connecte: true, telephone: `+${data.user.phone}` }
        },
        async deconnecter() { await sb.auth.signOut() },
        /** Le jeton de session, envoyé au Space avec chaque message : il sait ainsi qui décompter. */
        async jeton() { return (await sb.auth.getSession()).data.session?.access_token || null },

        async payer({ passId, famille, proche }) {
            const { data, error } = await sb.functions.invoke("creer-paiement", {
                body: { produit: `${famille}-${passId}`, ...(proche ? { proche: normaliserTelephone(proche) } : {}) },
            })
            if (error) {
                let message = "Le paiement n'a pas pu démarrer"
                try { message = (await error.context.json()).erreur || message } catch (_) { /* réponse non JSON */ }
                throw new Error(message)
            }
            return { achatId: data.achat_id, url: data.url_paiement || null }
        },
        async statutAchat(id) {
            const { data } = await sb.from("achats").select("statut, limite_paiement, beneficiaire, utilisateur").eq("id", id).maybeSingle()
            if (!data) return { statut: "inconnu" }
            let pass = null
            if (data.statut === "paye") {
                const r = await sb.from("pass").select("*").eq("achat_id", id).maybeSingle()
                if (r.data) pass = { ...r.data, prix: r.data.prix_fcfa, expire: Date.parse(r.data.expire_le) }
            }
            return { statut: data.statut, limite: Date.parse(data.limite_paiement), pass, proche: data.beneficiaire !== data.utilisateur }
        },
        async notifications() {
            const { data } = await sb.from("notifications").select("*").order("cree_le", { ascending: false }).limit(50)
            return (data || []).map(versNotif)
        },
        async marquerLues() { await sb.from("notifications").update({ lu: true }).eq("lu", false) },
        ecouter(f) { ecouteurs.add(f); return () => ecouteurs.delete(f) },
        /** Une question au grand modèle : la fonction « discuter » réserve, appelle l'API, puis décompte. */
        async discuter(donnees) {
            const { data, error } = await sb.functions.invoke("discuter", { body: donnees })
            if (error) {
                let corps = {}
                try { corps = await error.context.json() } catch (_) { /* réponse non JSON */ }
                throw Object.assign(new Error(corps.erreur || "modèle indisponible"), { statut: error.context?.status, solde: corps.solde })
            }
            return { ...data, solde: data.solde ? { ...data.solde, passes: data.solde.passes.map((p) => ({ ...p, expire: Date.parse(p.expire) })) } : null }
        },
        /** Règle 2 : le résumé d'une conversation de 20 messages (non décompté). */
        async resumer(historique) {
            const { data } = await sb.functions.invoke("discuter", { body: { action: "resumer", historique } })
            return String(data?.resume || "").trim()
        },
        // le décompte est fait sur le serveur, par la fonction « discuter » : rien à faire ici
        async consommer() { return { ok: true } },
        async effacer() { await sb.auth.signOut() },
    }
}
