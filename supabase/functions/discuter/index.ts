// Les grands modèles des forfaits IA, appelés DIRECTEMENT par leurs API (Anthropic, Google, OpenAI),
// à côté des compteurs : réserver -> appeler le modèle -> confirmer (ou annuler si pas de réponse).
//
// Appel depuis l'app :  supabase.functions.invoke("discuter", { body: { modele, question, contexte, historique, longue } })
//                       supabase.functions.invoke("discuter", { body: { action: "resumer", historique } })
// Secrets :  ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY (jamais dans l'app)
//
// Les quatre règles de la grille (« Vérification des pass Pro et Premium ») :
//   1. réponse plafonnée, réflexion comprise : 800 jetons sur Opus 5.5, 500 sur les autres ;
//      une « réponse longue » double le plafond et compte pour 2 messages ;
//   2. 20 messages au plus par conversation : l'app demande un résumé (action « resumer ») et repart de lui ;
//   3. cache des consignes et de l'historique ;
//   4. réflexion au minimum (effort « low ») sur les modèles Claude.

import Anthropic from "npm:@anthropic-ai/sdk@1"
import OpenAI from "npm:openai@7"
import { GoogleGenAI } from "npm:@google/genai@3"
import { createClient } from "npm:@supabase/supabase-js@2"

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const repondre = (corps: unknown, status = 200) =>
    new Response(JSON.stringify(corps), { status, headers: { ...CORS, "Content-Type": "application/json" } })

type Fournisseur = "anthropic" | "google" | "openai"
const MODELES: Record<string, { fournisseur: Fournisseur; jetons: number; debit?: boolean }> = {
    "claude-opus-5-5": { fournisseur: "anthropic", jetons: 800 },
    "gemini-4-argon": { fournisseur: "google", jetons: 500 },
    "claude-fable-5-2": { fournisseur: "anthropic", jetons: 500 },
    "gpt-6.3-astra": { fournisseur: "openai", jetons: 500 },
    "claude-haiku-5-5": { fournisseur: "anthropic", jetons: 500, debit: true }, // débit réduit
}
// environ 1 mot visible pour 2 jetons (la réflexion prend le reste)
const consignes = (mots: number) => `Tu es un assistant d'intelligence artificielle proposé par GT5 (GPUteam5), « l'opérateur de l'IA »,
dans l'application KORA, au Bénin. Tu aides pour tout : cours, exposés, mails, code, questions de la vie de tous les jours.
- Réponds dans la langue de la personne (en général le français), avec des mots simples et clairs.
- Ta réponse est limitée : environ ${mots} mots au plus. Va à l'essentiel et termine toujours tes phrases.
- Si la question touche à l'argent mobile ou à un message suspect : ne demande jamais de code secret ni de code PIN,
  rappelle qu'aucun agent n'en demande, et conseille d'appeler le service client officiel de l'opérateur.
- N'invente aucun numéro de téléphone ni aucun lien.`
const CONSIGNES_RESUME = `Résume cette conversation entre une personne et un assistant, en français, en 150 mots au plus :
le sujet, ce qui a été demandé, les réponses importantes et ce qui reste à faire. Pas de phrase d'introduction.`

type Message = { role: "user" | "assistant"; content: string }

// les clients des API, créés au premier appel (null si la clé manque dans les secrets)
const clients: Partial<{ anthropic: Anthropic; google: GoogleGenAI; openai: OpenAI }> = {}
function client<F extends Fournisseur>(f: F) {
    if (!clients[f]) {
        if (f === "anthropic" && Deno.env.get("ANTHROPIC_API_KEY")) clients.anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY"), timeout: 50_000 })
        if (f === "google" && Deno.env.get("GEMINI_API_KEY")) clients.google = new GoogleGenAI({ apiKey: Deno.env.get("GEMINI_API_KEY")! })
        if (f === "openai" && Deno.env.get("OPENAI_API_KEY")) clients.openai = new OpenAI({ apiKey: Deno.env.get("OPENAI_API_KEY"), timeout: 50_000 })
    }
    return clients[f] ?? null
}

async function viaAnthropic(modele: string, systeme: string, messages: Message[], plafond: number): Promise<string> {
    const c = client("anthropic")
    if (!c) throw new Error("ANTHROPIC_API_KEY manquante")
    const reponse = await c.beta.messages.create({
        model: modele,
        max_tokens: plafond,                      // règle 1 : réflexion comprise
        system: systeme,
        messages,
        output_config: { effort: "low" },         // règle 4
        cache_control: { type: "ephemeral" },     // règle 3
        // si le modèle refuse, l'API relance la même demande sur un modèle de secours (pas de secours pour Haiku)
        ...(modele === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
    })
    if (reponse.stop_reason === "refusal") return ""
    let texte = reponse.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim()
    if (reponse.stop_reason === "max_tokens" && texte) texte += " […]" // coupée par le plafond : on le montre
    return texte
}
async function viaGoogle(modele: string, systeme: string, messages: Message[], plafond: number): Promise<string> {
    const c = client("google")
    if (!c) throw new Error("GEMINI_API_KEY manquante")
    // règle 3 : Gemini met en cache tout seul les débuts de demande qui se répètent
    const r = await c.models.generateContent({
        model: modele,
        contents: messages.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
        config: { systemInstruction: systeme, maxOutputTokens: plafond },
    })
    return (r.text ?? "").trim()
}
async function viaOpenAI(modele: string, systeme: string, messages: Message[], plafond: number): Promise<string> {
    const c = client("openai")
    if (!c) throw new Error("OPENAI_API_KEY manquante")
    // règle 3 : OpenAI met en cache tout seul les débuts de demande qui se répètent
    const r = await c.responses.create({ model: modele, instructions: systeme, input: messages, max_output_tokens: plafond })
    return (r.output_text ?? "").trim()
}
const VIA = { anthropic: viaAnthropic, google: viaGoogle, openai: viaOpenAI }

/** L'historique envoyé par l'app, nettoyé : 40 tours au plus, qui commence par la personne. */
function nettoyer(historique: unknown, longueur = 2000): Message[] {
    let passe: unknown = historique
    if (typeof passe === "string") { try { passe = JSON.parse(passe) } catch { passe = [] } }
    const liste = (Array.isArray(passe) ? passe : [])
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.content)
        .map((m) => ({ role: m.role, content: String(m.content).slice(0, longueur) }) as Message)
        .slice(-40)
    while (liste.length && liste[0].role !== "user") liste.shift()
    return liste
}

Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS })
    if (req.method !== "POST") return repondre({ erreur: "méthode" }, 405)

    const jeton = req.headers.get("Authorization")?.replace(/^Bearer /i, "")
    const { data: { user } } = await admin.auth.getUser(jeton)
    if (!user) return repondre({ erreur: "connexion requise" }, 401)
    const corps = await req.json().catch(() => ({}))

    // règle 2 : le résumé d'une longue conversation, avec le modèle léger ; non décompté,
    // mais réservé à ceux qui ont déjà eu un pass (sinon n'importe qui dépenserait nos clés)
    if (corps.action === "resumer") {
        const { data: solde } = await admin.rpc("solde", { p_utilisateur: user.id })
        const passe = nettoyer(corps.historique)
        if (!solde?.aDejaEuUnPass || !passe.length) return repondre({ resume: "" })
        const texte = passe.map((m) => `${m.role === "user" ? "Personne" : "Assistant"} : ${m.content}`).join("\n").slice(0, 30000)
        try { return repondre({ resume: await viaAnthropic("claude-haiku-5-5", CONSIGNES_RESUME, [{ role: "user", content: texte }], 600) }) }
        catch (e) { console.error("résumé impossible", String(e).slice(0, 200)); return repondre({ resume: "" }) }
    }

    const modele = String(corps.modele ?? "")
    const m = MODELES[modele]
    const question = String(corps.question ?? "").trim().slice(0, 4000)
    if (!m || !question) return repondre({ erreur: "demande invalide" }, 400)
    const longue = !m.debit && corps.longue === true
    const messagesDecomptes = longue ? 2 : 1

    // 1. réserver : le crédit est bloqué avant d'appeler le modèle (deux demandes simultanées ne le dépensent pas deux fois)
    const { data: resa, error: errResa } = await admin.rpc("reserver", { p_utilisateur: user.id, p_modele: modele, p_messages: messagesDecomptes })
    if (errResa) return repondre({ erreur: errResa.message }, 500)
    if (!resa) {
        const { data: solde } = await admin.rpc("solde", { p_utilisateur: user.id })
        return repondre({ erreur: "solde insuffisant", solde }, 402)
    }

    // 2. appeler le modèle, directement par son API
    const plafond = m.jetons * (longue ? 2 : 1)
    let systeme = consignes(Math.floor(plafond / 2))
    const contexte = String(corps.contexte ?? "").trim()
    if (contexte) {
        systeme += "\n\nContexte : le modèle anti-arnaque KORA.lite a analysé ce message plus tôt dans la discussion. " +
            "Son verdict fait foi, ne le contredis pas :\n" + contexte.slice(0, 1500)
    }
    let reponse = ""
    try {
        reponse = (await VIA[m.fournisseur](modele, systeme, [...nettoyer(corps.historique), { role: "user", content: question }], plafond)).slice(0, 8000)
    } catch (e) {
        console.error(`${modele} a échoué`, String(e).slice(0, 200)) // jamais le contenu de la conversation
    }

    // 3. pas de réponse : le client ne paie pas. Réponse : on confirme le décompte (et les alertes 50/80/100 %)
    if (!reponse) {
        const { data: solde } = await admin.rpc("annuler", { p_reservation: resa })
        return repondre({ erreur: "modèle indisponible", solde }, 502)
    }
    const { data: fin } = await admin.rpc("confirmer", { p_reservation: resa })
    return repondre({ reponse, alerte: fin?.alerte ?? null, solde: fin?.solde ?? null })
})
