const test = require("node:test")
const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const { demarrerMiseAJour, PREMIERE_VERIFICATION, INTERVALLE } = require("../mise-a-jour")

function fauxUpdater({ nouvelle = null, echec = false } = {}) {
    const u = new EventEmitter()
    u.verifications = 0
    u.installe = null
    u.checkForUpdates = async () => {
        u.verifications++
        if (echec) { u.emit("error", new Error("pas d'internet")); throw new Error("pas d'internet") }
        if (!nouvelle) { u.emit("update-not-available", {}); return null }
        u.emit("update-available", { version: nouvelle })
        setImmediate(() => u.emit("update-downloaded", { version: nouvelle }))
        return { updateInfo: { version: nouvelle } }
    }
    u.quitAndInstall = (silencieux, relancer) => { u.installe = { silencieux, relancer } }
    return u
}
const minuteurs = () => {
    const t = { plusTard: [], repeter: [] }
    t.f = { plusTard: (f, ms) => t.plusTard.push(ms), repeter: (f, ms) => t.repeter.push(ms) }
    return t
}
const attendre = () => new Promise((ok) => setImmediate(ok))

test("rien dans l'appli non emballée", () => {
    const u = fauxUpdater({ nouvelle: "9.9.9" })
    assert.equal(demarrerMiseAJour({ updater: u, emballee: false, demander: async () => true }), null)
    assert.equal(u.verifications, 0)
})

test("vérifie 30 s après le démarrage puis toutes les 6 heures, télécharge tout seul", () => {
    const u = fauxUpdater()
    const t = minuteurs()
    demarrerMiseAJour({ updater: u, emballee: true, demander: async () => false, ...t.f })
    assert.deepEqual(t.plusTard, [PREMIERE_VERIFICATION])
    assert.deepEqual(t.repeter, [INTERVALLE])
    assert.equal(PREMIERE_VERIFICATION, 30000)
    assert.equal(INTERVALLE, 6 * 3600 * 1000)
    assert.equal(u.autoDownload, true)
    assert.equal(u.autoInstallOnAppQuit, true)
})

test("déjà à jour : rien n'est proposé", async () => {
    const u = fauxUpdater()
    let demandes = 0
    const m = demarrerMiseAJour({ updater: u, emballee: true, demander: async () => { demandes++; return true }, ...minuteurs().f })
    assert.equal(await m.verifier(), "a-jour")
    await attendre()
    assert.equal(demandes, 0)
    assert.equal(u.installe, null)
})

test("nouvelle version : notification, proposition, « Redémarrer maintenant » installe", async () => {
    const u = fauxUpdater({ nouvelle: "1.0.18" })
    const notes = []
    const demandes = []
    const m = demarrerMiseAJour({ updater: u, emballee: true, notifier: (t) => notes.push(t),
        demander: async (v) => { demandes.push(v); return true }, ...minuteurs().f })
    await m.verifier()
    await attendre(); await attendre()
    assert.equal(m.etat(), "prete")
    assert.deepEqual(demandes, ["1.0.18"])
    assert.match(notes[0], /1\.0\.18/)
    assert.deepEqual(u.installe, { silencieux: true, relancer: true })
})

test("« Plus tard » : rien n'est installé maintenant, ni reproposé ; l'installation se fera en quittant", async () => {
    const u = fauxUpdater({ nouvelle: "1.0.18" })
    let demandes = 0
    const m = demarrerMiseAJour({ updater: u, emballee: true, demander: async () => { demandes++; return false }, ...minuteurs().f })
    await m.verifier()
    await attendre(); await attendre()
    assert.equal(u.installe, null)
    assert.equal(await m.verifier(), "prete") // déjà téléchargée : on ne revérifie pas
    assert.equal(u.verifications, 1)
    u.emit("update-downloaded", { version: "1.0.18" })
    await attendre()
    assert.equal(demandes, 1)
    assert.equal(u.autoInstallOnAppQuit, true)
})

test("pas d'internet : pas d'erreur bloquante, on réessaiera", async () => {
    const u = fauxUpdater({ echec: true })
    const journal = []
    const m = demarrerMiseAJour({ updater: u, emballee: true, demander: async () => true, journal: (t) => journal.push(t), ...minuteurs().f })
    assert.equal(await m.verifier(), "erreur")
    assert.ok(journal.some((t) => t.includes("pas d'internet")))
    assert.equal(await m.verifier(), "erreur")
    assert.equal(u.verifications, 2)
})
