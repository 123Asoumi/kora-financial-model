// Mise à jour automatique de l'appli Windows (electron-updater, versions publiées sur GitHub).
//
// Au démarrage (après 30 s), puis toutes les 6 heures : KORA regarde si une version plus récente est publiée
// (fichier latest.yml de la dernière version GitHub). Si oui, il télécharge l'installateur en arrière-plan ;
// electron-updater vérifie son empreinte SHA-512 avant de l'utiliser. Une fois prêt, KORA propose
// « Redémarrer maintenant » ; sinon, la mise à jour s'installe toute seule quand on quitte KORA.
// Rien ne se passe dans l'appli non emballée (npm start) ni si la vérification échoue (pas d'internet…).
//
// Sans Electron dans ce fichier : tout est passé en paramètre, pour le tester (tests/mise-a-jour.test.js).

const PREMIERE_VERIFICATION = 30 * 1000
const INTERVALLE = 6 * 60 * 60 * 1000

/**
 * @param {object} o
 * @param {object} o.updater      l'autoUpdater d'electron-updater (ou un faux pour les tests)
 * @param {boolean} o.emballee    app.isPackaged
 * @param {(v: string) => Promise<boolean>} o.demander  propose de redémarrer ; vrai si la personne accepte
 * @param {(texte: string) => void} [o.notifier]        petite notification Windows
 * @param {(t: string) => void} [o.journal]
 * @param {Function} [o.plusTard]  setTimeout
 * @param {Function} [o.repeter]   setInterval
 * @returns {{ verifier: () => Promise<string>, etat: () => string } | null}
 */
function demarrerMiseAJour({ updater, emballee, demander, notifier = () => {}, journal = () => {},
    plusTard = setTimeout, repeter = setInterval }) {
    if (!emballee || !updater) return null
    let etat = "rien"
    let proposee = null // version déjà proposée : on ne redemande pas toutes les 6 heures

    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
    updater.allowPrerelease = false
    updater.logger = null

    updater.on("update-available", (info) => { etat = "telechargement"; journal(`mise à jour ${info?.version} : téléchargement`) })
    updater.on("update-not-available", () => { if (etat !== "prete") etat = "a-jour" })
    updater.on("error", (e) => { if (etat !== "prete") etat = "erreur"; journal(`mise à jour : ${e?.message || e}`) })
    updater.on("update-downloaded", async (info) => {
        etat = "prete"
        const version = info?.version || ""
        if (proposee === version) return
        proposee = version
        notifier(`KORA-lite ${version} est prête. Elle s'installera quand tu quitteras KORA.`)
        let oui = false
        try { oui = await demander(version) } catch (_) {}
        if (oui) updater.quitAndInstall(true, true) // installation silencieuse, puis KORA redémarre
    })

    const verifier = async () => {
        if (etat === "prete" || etat === "telechargement") return etat
        try { await updater.checkForUpdates() } catch (e) { etat = "erreur"; journal(`mise à jour : ${e?.message || e}`) }
        return etat
    }
    plusTard(verifier, PREMIERE_VERIFICATION)
    repeter(verifier, INTERVALLE)
    return { verifier, etat: () => etat }
}

module.exports = { demarrerMiseAJour, PREMIERE_VERIFICATION, INTERVALLE }
