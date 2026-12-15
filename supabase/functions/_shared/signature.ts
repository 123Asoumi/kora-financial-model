// Vérification de la signature d'une notification Chariow.
//
// Ce qui est confirmé (doc Chariow, guide « Best Practices ») : HMAC-SHA256 calculé sur le corps
// BRUT de la requête, avec le secret de signature du webhook, envoyé en hexadécimal préfixé « sha256= ».
// À CONFIRMER dans le tableau de bord Chariow : le nom exact de l'en-tête (l'exemple de la doc
// utilise « x-chariow-signature ») — il est réglable par la variable CHARIOW_SIGNATURE_HEADER.

const enc = new TextEncoder()

function hex(buf: ArrayBuffer): string {
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/** Comparaison en temps constant : ne révèle pas, par sa durée, où la signature diffère. */
function egaux(a: string, b: string): boolean {
    if (a.length !== b.length) return false
    let d = 0
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
    return d === 0
}

export async function signer(corpsBrut: string, secret: string): Promise<string> {
    const cle = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    return hex(await crypto.subtle.sign("HMAC", cle, enc.encode(corpsBrut)))
}

/** true seulement si l'en-tête porte la bonne signature du corps brut. */
export async function signatureValide(corpsBrut: string, entete: string | null, secret: string): Promise<boolean> {
    if (!entete || !secret) return false
    const recue = entete.trim().replace(/^sha256=/i, "").toLowerCase()
    return egaux(recue, await signer(corpsBrut, secret))
}
