// Étape 4 : Chariow prévient que la vente est payée (ou a échoué) -> on active le pass.
//
// Déploiement :  supabase functions deploy webhook-chariow --no-verify-jwt
// (Chariow n'a pas de compte Supabase : c'est la SIGNATURE qui authentifie l'appel.)
// Secrets :      CHARIOW_WEBHOOK_SECRET  (secret de signature du webhook, tableau de bord Chariow)
//                CHARIOW_SIGNATURE_HEADER (facultatif, défaut « x-chariow-signature »)
// URL à donner à Chariow : https://<projet>.supabase.co/functions/v1/webhook-chariow

import { createClient } from "npm:@supabase/supabase-js@2"
import { signatureValide } from "../_shared/signature.ts"

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
const SECRET = Deno.env.get("CHARIOW_WEBHOOK_SECRET") ?? ""
const ENTETE = Deno.env.get("CHARIOW_SIGNATURE_HEADER") ?? "x-chariow-signature"

type Evenement = {
    id: string               // identifiant unique de l'événement (anti-doublon)
    type: string
    issue: "paye" | "echoue" | "autre"
    reference?: string       // notre référence GT5-XXXX, renvoyée par Chariow
    venteId?: string
    montant?: number         // en FCFA
    devise?: string
}

// À ADAPTER au format réel des notifications Chariow (voir la partie Chariow du document).
// Seuls ces champs sont gardés : ni téléphone ni e-mail du client ne sont stockés.
function lireEvenement(j: any): Evenement {
    const vente = j.data ?? j.sale ?? j
    const type = String(j.event ?? j.type ?? "")
    return {
        id: String(j.id ?? j.event_id ?? `${type}:${vente.id}`),
        type,
        issue: /completed|succe|paid/i.test(type) ? "paye" : /fail|cancel|expired/i.test(type) ? "echoue" : "autre",
        reference: vente.metadata?.reference ?? vente.custom_fields?.reference ?? vente.reference,
        venteId: vente.id ? String(vente.id) : undefined,
        montant: Number(vente.amount ?? vente.total ?? NaN),
        devise: vente.currency ?? "XOF",
    }
}

Deno.serve(async (req) => {
    if (req.method !== "POST") return new Response("méthode", { status: 405 })
    const brut = await req.text() // le corps BRUT : la signature est calculée dessus, avant tout JSON.parse
    if (!(await signatureValide(brut, req.headers.get(ENTETE), SECRET))) {
        return new Response("signature invalide", { status: 401 })
    }
    let e: Evenement
    try { e = lireEvenement(JSON.parse(brut)) } catch { return new Response("json", { status: 400 }) }

    // anti-doublon : Chariow peut renvoyer la même notification ; on ne la traite qu'une fois
    const { error: dup } = await admin.from("evenements_chariow").insert({
        id: e.id, type: e.type, reference: e.reference ?? null,
        charge: { venteId: e.venteId, montant: e.montant, devise: e.devise, issue: e.issue },
    })
    if (dup) {
        const { data } = await admin.from("evenements_chariow").select("traite").eq("id", e.id).single()
        if (data?.traite) return new Response("déjà traité", { status: 200 })
    }

    let erreur: string | null = null
    if (!e.reference) erreur = "référence GT5 absente"
    else if (e.issue === "paye") {
        const { error } = await admin.rpc("activer_pass", {
            p_reference: e.reference, p_vente_id: e.venteId ?? e.id, p_montant: e.montant, p_devise: e.devise,
        })
        if (error) erreur = error.message
    } else if (e.issue === "echoue") {
        const { error } = await admin.rpc("echec_achat", { p_reference: e.reference })
        if (error) erreur = error.message
    }
    await admin.from("evenements_chariow").update({ traite: !erreur, erreur }).eq("id", e.id)
    // Une erreur métier (montant faux, référence inconnue) ne se corrige pas en renvoyant :
    // on répond 200 et l'erreur reste dans evenements_chariow pour vérification à la main.
    return new Response(erreur ? "enregistré avec erreur" : "ok", { status: 200 })
})
