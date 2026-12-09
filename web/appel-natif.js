// Suivre un appel en français SANS serveur, dans l'appli Android : la reconnaissance vocale du téléphone
// (pack français hors ligne si installé) écoute en continu, via le plugin VoixKora
// (demarrerEcouteAppel / finirEcouteAppel, évènement « appel »). Remplace whisper-small du Space.
// Module sans dépendance : tests/appel_natif.mjs le teste avec un faux plugin.

/**
 * Démarre l'écoute. Renvoie { fin: Promise<{ texte, duree, niveauMax, echec }>, arreter() }.
 * surTexte(texte cumulé) et surNiveau(0..1) suivent l'appel en direct.
 * Si la reconnaissance s'arrête en route (micro coupé pendant l'appel…), fin se résout avec
 * echec = la raison et le texte déjà entendu. Lève une erreur si l'écoute ne peut pas démarrer.
 */
export async function ecouterAppelNatif(plugin, { surTexte, surNiveau, dureeMax = 300000 } = {}) {
    let texte = "", niveauMax = 0, echec = "", termine = false, minuterie = 0
    let finir
    const fin = new Promise((ok) => { finir = ok })
    const debut = Date.now()
    const ecoute = await plugin.addListener("appel", (e) => {
        if (e.etat === "niveau") {
            const n = Number(e.niveau) || 0
            niveauMax = Math.max(niveauMax, n)
            surNiveau?.(n)
            return
        }
        if (e.texte) { texte = e.texte; surTexte?.(texte) }
        if (e.etat === "echec") { echec = e.detail || "la reconnaissance vocale s'est arrêtée"; arreter() }
    })
    async function arreter() {
        if (termine) return
        termine = true
        clearTimeout(minuterie)
        let r = null
        try { r = await plugin.finirEcouteAppel() } catch (_) {}
        ecoute.remove()
        const final = (r?.texte || texte || "").trim()
        // la reconnaissance donne des mots : un texte entendu prouve qu'il y avait du son
        finir({ texte: final, duree: (Date.now() - debut) / 1000, niveauMax: final ? Math.max(niveauMax, 0.1) : niveauMax, echec })
    }
    try {
        await plugin.demarrerEcouteAppel()
    } catch (e) {
        ecoute.remove()
        throw e
    }
    minuterie = setTimeout(arreter, dureeMax)
    return { fin, arreter }
}
