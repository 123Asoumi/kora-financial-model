// Lot 3 : mises à jour du modèle (web/maj-modele.js), chaque cas, sans navigateur ni réseau.
//
//   node tests/maj_modele.mjs      (lancé aussi par python -m pytest tests/)
import { readFileSync } from "node:fs"
import { chargerModele, verifierMiseAJour, sha256, SEMAINE, JOUR } from "../web/maj-modele.js"

const LIVRE = readFileSync(new URL("../web/kora_lite.json", import.meta.url), "utf8")
const VERSION = JSON.parse(LIVRE).version
const ADRESSE = "https://exemple.test/web/"
const WIFI = { type: "wifi" }

/** Un modèle « publié » : même poids, autre version (ou modifié par `changer`). */
function publier(version, changer = (m) => m) {
    const json = JSON.stringify(changer({ ...JSON.parse(LIVRE), version }))
    return json
}
async function manifeste(json, extra = {}) {
    const m = JSON.parse(json)
    return JSON.stringify({ nom: "KORA-lite", version: m.version, format: 1, fichier: "kora_lite.json", sha256: await sha256(json), ...extra })
}
/** Un faux réseau : adresse → texte. Compte les requêtes. */
function reseau(fichiers) {
    const f = async (url) => {
        f.appels.push(String(url))
        const texte = fichiers[String(url)]
        if (texte === undefined) return { ok: false, status: 404 }
        return { ok: true, status: 200, json: async () => JSON.parse(texte), text: async () => texte }
    }
    f.appels = []
    return f
}
function stockage() {
    const d = new Map(), infos = new Map()
    return {
        d, infos,
        async lire(k) { return d.get(k) ?? null }, async ecrire(k, v) { d.set(k, v) }, async effacer(k) { d.delete(k) },
        info(k, v) { if (v === undefined) return infos.get(k) ?? null; infos.set(k, v) },
    }
}

let echecs = 0
function verifier(ok, quoi) { console.log(`${ok ? "ok  " : "ÉCHEC"} ${quoi}`); if (!ok) echecs++ }
const local = { "kora_lite.json": LIVRE }
const maintenant = Date.parse("2026-12-09T10:00:00Z")

// 1. rien de téléchargé : le modèle de l'appli
{
    const s = stockage()
    const r = await chargerModele({ fetch: reseau(local), stockage: s })
    verifier(r.origine === "appli" && r.modele.version === VERSION, "sans mise à jour : modèle livré avec l'appli")
}
// 2. un modèle plus récent, intact : installé, puis utilisé au démarrage suivant
{
    const s = stockage()
    const neuf = publier("9.0.0")
    const net = reseau({ [`${ADRESSE}modele.json`]: await manifeste(neuf), [`${ADRESSE}kora_lite.json`]: neuf })
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: s, fetch: net, maintenant, connexion: WIFI })
    verifier(e === "installe", `modèle plus récent et intact : installé (${e})`)
    const r = await chargerModele({ fetch: reseau(local), stockage: s })
    verifier(r.origine === "telecharge" && r.modele.version === "9.0.0", "au démarrage suivant : le modèle téléchargé est utilisé")
    // 3. la semaine suivante n'est pas encore là : aucune requête
    const net2 = reseau({})
    const e2 = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: "9.0.0", stockage: s, fetch: net2, maintenant: maintenant + 3 * JOUR, connexion: WIFI })
    verifier(e2 === "recent" && net2.appels.length === 0, "moins d'une semaine après : aucune requête")
    // 4. une semaine après, déjà à jour
    const net3 = reseau({ [`${ADRESSE}modele.json`]: await manifeste(neuf) })
    const e3 = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: "9.0.0", stockage: s, fetch: net3, maintenant: maintenant + SEMAINE, connexion: WIFI })
    verifier(e3 === "a-jour" && net3.appels.length === 1, "une semaine après, même version : rien à télécharger")
    // 5. une version encore plus récente : la 9.0.0 devient le « précédent »
    const plusNeuf = publier("9.1.0")
    const net4 = reseau({ [`${ADRESSE}modele.json`]: await manifeste(plusNeuf), [`${ADRESSE}kora_lite.json`]: plusNeuf })
    await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: "9.0.0", stockage: s, fetch: net4, maintenant: maintenant + 2 * SEMAINE, connexion: WIFI })
    verifier(JSON.parse(JSON.parse(s.d.get("precedent")).json).version === "9.0.0", "l'ancien modèle est gardé comme précédent")
    // 6. le modèle actuel s'abîme dans le téléphone : retour automatique au précédent, l'abîmé est effacé
    const abime = JSON.parse(s.d.get("actuel"))
    s.d.set("actuel", JSON.stringify({ ...abime, json: abime.json.replace('"intercept":[', '"intercept":[9,') }))
    const r2 = await chargerModele({ fetch: reseau(local), stockage: s })
    verifier(r2.origine === "precedent" && r2.modele.version === "9.0.0" && !s.d.has("actuel"), "modèle abîmé : retour automatique au précédent")
    // 7. le précédent aussi abîmé : retour au modèle de l'appli
    s.d.set("precedent", "pas du json")
    const r3 = await chargerModele({ fetch: reseau(local), stockage: s })
    verifier(r3.origine === "appli", "tout est abîmé : retour au modèle livré avec l'appli")
}
// 8. empreinte différente (fichier modifié en route) : refusé, rien n'est stocké, on réessaie demain
{
    const s = stockage()
    const neuf = publier("9.0.0")
    const net = reseau({ [`${ADRESSE}modele.json`]: await manifeste(neuf), [`${ADRESSE}kora_lite.json`]: neuf.replace("9.0.0", "9.0.0 ") })
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: s, fetch: net, maintenant, connexion: WIFI })
    verifier(e.startsWith("refuse") && /empreinte/.test(e) && s.d.size === 0, `empreinte différente : refusé (${e})`)
    const e2 = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: s, fetch: net, maintenant: maintenant + JOUR - 1000, connexion: WIFI })
    const e3 = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: s, fetch: net, maintenant: maintenant + JOUR, connexion: WIFI })
    verifier(e2 === "recent" && e3 !== "recent", "après un refus : nouvel essai le lendemain, pas une semaine après")
}
// 9. empreinte juste mais modèle qui ne reconnaît plus une arnaque évidente : refusé par l'autotest
{
    const s = stockage()
    const mauvais = publier("9.0.0", (m) => ({ ...m, intercept: [50, -50, -50, -50, -50] })) // tout « légitime »
    const net = reseau({ [`${ADRESSE}modele.json`]: await manifeste(mauvais), [`${ADRESSE}kora_lite.json`]: mauvais })
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: s, fetch: net, maintenant, connexion: WIFI })
    verifier(/autotest/.test(e) && s.d.size === 0, `modèle qui rate l'autotest : refusé (${e})`)
}
// 10. format inconnu (moteur trop ancien pour ce modèle) : refusé sans téléchargement
{
    const neuf = publier("9.0.0")
    const net = reseau({ [`${ADRESSE}modele.json`]: await manifeste(neuf, { format: 2 }), [`${ADRESSE}kora_lite.json`]: neuf })
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: stockage(), fetch: net, maintenant, connexion: WIFI })
    verifier(/format/.test(e) && net.appels.length === 1, `format inconnu : refusé sans télécharger le modèle (${e})`)
}
// 11. pas de Wi-Fi (données mobiles, ou économie de données) : aucune requête
for (const connexion of [{ type: "cellular" }, { type: "wifi", saveData: true }]) {
    const net = reseau({})
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: stockage(), fetch: net, maintenant, connexion })
    verifier(e === "pas-wifi" && net.appels.length === 0, `sans Wi-Fi (${JSON.stringify(connexion)}) : aucune requête`)
}
// 12. l'appli est mise à jour avec un modèle plus récent que celui téléchargé : celui de l'appli gagne
{
    const s = stockage()
    const vieux = publier("1.0.0")
    await s.ecrire("actuel", JSON.stringify({ sha: await sha256(vieux), json: vieux }))
    const r = await chargerModele({ fetch: reseau(local), stockage: s })
    verifier(r.origine === "appli", "modèle téléchargé plus ancien que celui de l'appli : celui de l'appli gagne")
}
// 13. réseau en panne : jamais d'erreur, l'appli continue
{
    const f = async () => { throw new Error("hors ligne") }
    const e = await verifierMiseAJour({ adresse: ADRESSE, versionUtilisee: VERSION, stockage: stockage(), fetch: f, maintenant, connexion: WIFI })
    verifier(e.startsWith("refuse"), `réseau en panne : refus silencieux (${e})`)
}

if (echecs) { console.error(`${echecs} vérification(s) en échec`); process.exit(1) }
console.log("Mises à jour du modèle : tous les cas sont bons.")
