// Étape 3 : le client a choisi son pass -> on crée l'achat « en attente » et on demande le paiement à Chariow.
//
// Appel depuis l'app :  supabase.functions.invoke("creer-paiement", { body: { produit: "pro-p500" } })
// (la session du client est jointe automatiquement : on sait QUI achète)
// Secrets :  CHARIOW_API_KEY (clé API Chariow, jamais dans l'app), CHARIOW_API_URL

import { createClient } from "npm:@supabase/supabase-js@2"

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const repondre = (corps: unknown, status = 200) =>
    new Response(JSON.stringify(corps), { status, headers: { ...CORS, "Content-Type": "application/json" } })

// À ADAPTER à l'API Chariow (partie Chariow du document). Ce qu'il faut obtenir de Chariow :
// une demande de paiement pour CE produit, qui transporte NOTRE référence et la renvoie dans le webhook.
// Rend l'URL de paiement Chariow (ou null si Chariow envoie directement l'invite Mobile Money).
async function demanderPaiementChariow(p: {
    chariowProduitId: string; reference: string; prix: number; telephone?: string; email?: string
}): Promise<string | null> {
    const url = Deno.env.get("CHARIOW_API_URL"), cle = Deno.env.get("CHARIOW_API_KEY")
    if (!url || !cle) throw new Error("Chariow n'est pas configuré")
    const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            product_id: p.chariowProduitId,
            metadata: { reference: p.reference },
            customer: { phone: p.telephone, email: p.email },
        }),
    })
    if (!r.ok) throw new Error(`Chariow a refusé (${r.status})`)
    const j = await r.json()
    return j.checkout_url ?? j.url ?? j.data?.checkout_url ?? null
}

Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS })
    if (req.method !== "POST") return repondre({ erreur: "méthode" }, 405)

    const jeton = req.headers.get("Authorization")?.replace(/^Bearer /i, "")
    const { data: { user } } = await admin.auth.getUser(jeton)
    if (!user) return repondre({ erreur: "connexion requise" }, 401)

    const { produit } = await req.json().catch(() => ({}))
    if (typeof produit !== "string") return repondre({ erreur: "produit manquant" }, 400)

    // le prix vient du catalogue côté serveur, jamais du téléphone
    const { data: achat, error } = await admin.rpc("creer_achat", { p_utilisateur: user.id, p_produit: produit })
    if (error) return repondre({ erreur: error.message }, 400)
    const { data: prod } = await admin.from("produits").select("chariow_produit_id").eq("id", produit).single()
    if (!prod?.chariow_produit_id) return repondre({ erreur: "pass pas encore en vente" }, 409)

    try {
        const url = await demanderPaiementChariow({
            chariowProduitId: prod.chariow_produit_id, reference: achat.reference, prix: achat.prix_fcfa,
            telephone: user.phone ?? undefined, email: user.email ?? undefined,
        })
        // l'app affiche « Valide le paiement sur ton téléphone » puis attend la notification pass_actif
        return repondre({ achat_id: achat.id, reference: achat.reference, prix: achat.prix_fcfa, url_paiement: url })
    } catch (e) {
        await admin.rpc("echec_achat", { p_reference: achat.reference })
        return repondre({ erreur: String((e as Error).message) }, 502)
    }
})
