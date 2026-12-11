// L'assistant hors ligne de KORA (version gratuite) : des fiches de réponses écrites et vérifiées à la main,
// dans le téléphone, sans aucun appel au serveur. Jamais un conseil inventé.
//
// Comment KORA choisit la fiche : comme KORA-lite, avec les n-grammes de caractères (2 à 5, par mot).
// La question est comparée aux exemples de chaque fiche (TF-IDF + cosinus), et les mots-clés de la fiche
// ajoutent un bonus. Les fiches « urgentes » (déjà victime) passent avant tout dès que leurs mots-clés
// sont là. Si rien n'est assez proche, KORA rappelle les deux règles d'or (ou, en ligne, passe la main
// à l'assistant libre, s'il est activé).
//
// Le verdict reste toujours celui de KORA-lite : ces fiches donnent des gestes, jamais un verdict.
// Les conseils suivent ceux de la carte de verdict et d'ETAPES_URGENCE (phrases.js).
// Pour ajouter une fiche : un id, des exemples de questions (5 à 8, formulés comme les gens écrivent),
// des mots-clés, la réponse ; puis vérifier tests/questions_assistant.json (python -m pytest tests/).

import { ngrammes, enleverTons } from "./kora-engine.js"

export const FICHES = [
    {
        id: "deja_paye", urgent: true,
        mots: /(d[ée]j[àa]|j'ai|je lui ai|je leur ai) ?(donn[ée]|envoy[ée]|pay[ée]|transf[ée]r[ée]|valid[ée]|tap[ée])|on m'a (vol[ée]|arnaqu)|je me suis fait (avoir|arnaquer)|j'ai [ée]t[ée] (arnaqu|vol)|perdu mon argent|trop tard/i,
        exemples: ["j'ai déjà payé, je fais quoi", "j'ai donné mon code", "j'ai envoyé l'argent à l'escroc", "je me suis fait arnaquer",
            "on m'a volé mon argent", "j'ai validé la transaction", "c'est trop tard j'ai payé"],
        reponse: "Agis vite. 1) Appelle tout de suite le service client officiel de ton opérateur pour bloquer la transaction. 2) Change ton code secret. 3) Garde les captures et le numéro de l'escroc, puis porte plainte au commissariat. 4) Préviens tes proches : l'escroc peut utiliser ton nom.",
    },
    {
        id: "recuperer",
        mots: /r[ée]cup[ée]rer|ravoir|retrouver|rembours[ée] par|revoir mon argent|annuler (la|le) (transaction|transfert)/i,
        exemples: ["est-ce que je peux récupérer mon argent", "comment ravoir mon argent", "l'opérateur peut-il annuler la transaction",
            "est-ce qu'on peut me rembourser après une arnaque", "mon argent est perdu pour toujours"],
        reponse: "C'est possible seulement si tu agis très vite : l'argent peut encore être bloqué tant que l'escroc ne l'a pas retiré. Appelle tout de suite le service client officiel de ton opérateur et demande le blocage de la transaction, puis porte plainte avec les captures et le numéro. Plus tu attends, plus c'est difficile. Méfie-toi aussi de ceux qui promettent de récupérer ton argent contre des frais : c'est souvent une deuxième arnaque.",
    },
    {
        id: "faux_depot",
        mots: /(d[ée]p[ôo]t|envoy[ée]|transf[ée]r[ée]|mis).{0,40}(par )?erreur|renvoy|rembours|tromp[ée] de num[ée]ro/i,
        exemples: ["on m'a envoyé de l'argent par erreur", "il veut que je renvoie l'argent", "quelqu'un s'est trompé de numéro et veut que je rembourse",
            "j'ai reçu un dépôt par erreur", "elle demande que je lui retourne son transfert"],
        reponse: "C'est le piège du faux dépôt. Ne renvoie rien. Vérifie d'abord ton vrai solde avec le code de ton opérateur (pas avec le SMS). Si l'argent n'y est pas, c'est une arnaque. S'il est vraiment arrivé, c'est l'opérateur qui annule la transaction, pas toi.",
    },
    {
        id: "compte_bloque",
        mots: /compte.{0,25}(bloqu|suspendu|d[ée]sactiv|ferm)|(d[ée]bloquer|r[ée]activer|suspendre).{0,20}compte|bloqu[ée].{0,20}compte/i,
        exemples: ["mon compte est bloqué", "comment débloquer mon compte", "mon compte va être suspendu", "ils vont fermer mon compte",
            "réactiver mon compte mobile money", "on dit que mon compte est désactivé"],
        reponse: "Un opérateur ne bloque pas ton compte par un SMS qui te demande d'agir vite, et ne demande jamais d'argent, de code ni de clic sur un lien pour le débloquer. Ne réponds pas et ne clique sur rien. Vérifie toi-même : appelle le service client officiel de ton opérateur, ou passe dans une de ses agences.",
    },
    {
        id: "code",
        mots: /\b(code|pin|mot de passe|otp)\b|6 chiffres/i,
        exemples: ["on m'a demandé mon code", "je dois donner mon code secret", "il veut le code que je vais recevoir", "on me demande mon pin",
            "donner le code reçu par sms", "c'est normal qu'on demande mon mot de passe"],
        reponse: "Ton code secret, ton PIN et les codes reçus par SMS ne se donnent à personne : ni à un agent, ni à un proche, ni à moi. Personne de sérieux ne te les demandera.",
    },
    {
        id: "faux_agent",
        mots: /(faux|vrai) agent|agent (mtn|moov|celtiis)|service client|se (fait passer|pr[ée]sente)|de la part de (mtn|moov|celtiis)/i,
        exemples: ["comment reconnaître un faux agent", "un agent mtn m'appelle", "c'est vraiment le service client", "quelqu'un se fait passer pour moov",
            "un agent me dit qu'il y a une erreur sur mon compte", "il dit qu'il travaille chez celtiis"],
        reponse: "Un vrai agent ne te demande jamais ton code secret, ton PIN ou un code reçu par SMS, ni de l'argent pour débloquer ton compte. Il ne te presse pas. Au moindre doute : raccroche et appelle toi-même le service client officiel de ton opérateur.",
    },
    {
        id: "proche_whatsapp",
        mots: /whats ?app|un (ami|proche|parent)|mon (fr[èe]re|cousin|oncle|p[èe]re|fils|ami)|ma (s[œo]eur|tante|m[èe]re|fille|cousine|amie)|pirat/i,
        exemples: ["un proche me demande de l'argent sur whatsapp", "mon ami a besoin d'un dépannage urgent", "le whatsapp de ma soeur demande de l'argent",
            "compte whatsapp piraté", "mon frère m'écrit d'un nouveau numéro"],
        reponse: "Si un proche te demande de l'argent ou un code en urgence sur WhatsApp, appelle-le sur son numéro habituel avant tout : son compte a peut-être été piraté. Et ne donne jamais un code à 6 chiffres reçu par SMS : c'est la clé de ton propre WhatsApp.",
    },
    {
        id: "lien",
        mots: /\blien\b|cliqu|site|t[ée]l[ée]charg|install|appli(cation)?/i,
        exemples: ["je peux cliquer sur le lien", "on m'a envoyé un lien", "il faut télécharger une application", "installer une appli pour recevoir l'argent",
            "c'est quoi ce site"],
        reponse: "Ne clique pas et n'installe rien. Les opérateurs n'envoient pas de lien pour débloquer un compte ou toucher un gain. Un lien peut voler tes accès. Pour vérifier, envoie-moi une capture du message.",
    },
    {
        id: "pret",
        mots: /pr[êe]t\b|pr[êe]ts|cr[ée]dit|emprunt|frais de dossier|sans garantie/i,
        exemples: ["prêt rapide sans garantie", "on me propose un crédit", "payer des frais de dossier pour un prêt", "emprunter de l'argent sur mobile money"],
        reponse: "Un vrai prêt ne demande jamais de payer des frais avant de recevoir l'argent. Si on te demande de payer d'abord, c'est une arnaque.",
    },
    {
        id: "faux_gain",
        mots: /gagn|gain|tirage|loterie|promo|cadeau|bonus|r[ée]compense/i,
        exemples: ["j'ai gagné au tirage", "on m'annonce un gain", "c'est une vraie promotion", "payer pour retirer mon cadeau", "bonus mobile money"],
        reponse: "Si tu dois payer, ou donner un code, pour recevoir un gain, c'est une arnaque. Les vraies promotions ne demandent ni code ni frais.",
    },
    {
        id: "solde",
        mots: /solde|(argent|d[ée]p[ôo]t).{0,25}(arriv|re[çc]u|vrai)|v[ée]rifier mon compte/i,
        exemples: ["comment vérifier mon solde", "l'argent est bien arrivé", "comment savoir si j'ai vraiment reçu l'argent", "voir mon vrai solde"],
        reponse: "Pour connaître ton vrai solde, compose le code de ton opérateur ou ouvre son appli officielle. Ne te fie jamais à un SMS envoyé depuis un numéro ordinaire.",
    },
    {
        id: "signaler",
        mots: /signal|d[ée]non|plainte|police|commissariat|cybercrim|bloquer (ce|le|son) num/i,
        exemples: ["comment signaler une arnaque", "porter plainte contre un escroc", "où dénoncer ce numéro", "aller à la police", "signaler un numéro d'arnaqueur"],
        reponse: "1) Signale le numéro au service client officiel de ton opérateur : il peut le bloquer. 2) Porte plainte au commissariat ou auprès de la police chargée de la cybercriminalité, avec les captures, le numéro et l'heure des messages. 3) Bloque le numéro dans ton téléphone. 4) Préviens tes proches avec « Prévenir un proche » sous mon verdict.",
    },
    {
        id: "reconnaitre",
        mots: /(reconna[îi](s|tre)|savoir si|signes?|rep[ée]rer).{0,30}(arnaque|escro|faux|louche)|c'est quoi une arnaque/i,
        exemples: ["comment reconnaître une arnaque", "les signes d'une arnaque", "comment savoir si c'est une arnaque", "repérer un escroc", "comment ne pas se faire arnaquer"],
        reponse: "Les signes qui ne trompent pas : on te presse (« vite », « dernier délai »), on te demande un code, ou de l'argent avant de recevoir quelque chose, on t'envoie un lien, ou le message vient d'un numéro ordinaire au lieu du nom officiel de l'opérateur. Au moindre doute, envoie-moi le message ou une capture : je te dis ce que j'en pense.",
    },
    {
        id: "appel",
        mots: /\bappels?\b|suivre (un|l'|mon) appel|[ée]couter/i,
        exemples: ["suivre un appel", "écouter un appel suspect", "quelqu'un m'appelle maintenant", "tu peux écouter mon appel"],
        reponse: "Pendant un appel suspect, mets le haut-parleur, touche la bulle KORA, puis « Suivre un appel ». À la fin, je te dis si c'est une arnaque. Tu trouves aussi « Suivre un appel » dans le menu de la mascotte.",
    },
    {
        id: "capture",
        mots: /capture|bulle|[ée]cran|image|photo/i,
        exemples: ["envoyer une capture d'écran", "je peux t'envoyer une photo", "comment marche la bulle", "lire une image"],
        reponse: "Touche la bulle KORA sur n'importe quelle appli, puis « Capture de l'écran » : je lis le message et je te dis si c'est une arnaque. Dans l'appli, le bouton image de la barre de message marche aussi.",
    },
    {
        id: "donnees",
        mots: /donn[ée]es|confidenti|vie priv[ée]e|espion|s[ée]curit[ée]|envoy[ée]s? (quelque part|[àa] (un )?serveur)/i,
        exemples: ["mes données sont-elles protégées", "c'est confidentiel", "tu envoies mes messages à un serveur", "respect de la vie privée"],
        reponse: "Les messages en français, les captures et les questions courantes sont traités dans ton téléphone. Seuls le fon, l'écoute des appels et l'assistant libre passent par notre service en ligne, sans compte et sans ton nom. Ton historique reste sur ton téléphone : tu peux l'effacer dans Paramètres.",
    },
    {
        id: "fon",
        mots: /\bfon\b|fɔngbe|fongbe|ma langue/i,
        exemples: ["tu parles fon", "écrire en fon", "parler dans ma langue", "fongbe"],
        reponse: "Touche « FR » en haut pour passer en fon : tu peux m'écrire ou me parler en fon, et je te réponds en fon.",
    },
]

export const PAR_DEFAUT = "Je n'ai pas de réponse précise à ça pour le moment. Retiens les deux règles d'or : ne donne jamais ton code, et vérifie toujours auprès du service client officiel. Si quelque chose te paraît louche, envoie-moi une capture ou suis l'appel avec moi."

const BONUS_MOTS = 0.25 // un mot-clé de la fiche dans la question
const SEUIL = 0.3       // avec un mot-clé : en dessous, aucune fiche n'est assez proche
const SEUIL_SANS_MOT = 0.45 // sans mot-clé, il faut des exemples vraiment proches (« football » ≠ « fon »)

// Le même découpage que KORA-lite : tons enlevés, minuscules, n-grammes de 2 à 5 caractères par mot
const prep = (t) => enleverTons(String(t || "")).toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").replace(/\s+/g, " ").trim()
function compter(t) {
    const c = new Map()
    for (const g of ngrammes(prep(t), 2, 5)) c.set(g, (c.get(g) || 0) + 1)
    return c
}
// TF-IDF (tf sous-linéaire, idf lissé comme scikit-learn) appris sur les exemples, une fois au chargement
const DOCS = FICHES.flatMap((f, i) => f.exemples.map((e) => ({ i, c: compter(e) })))
const IDF = new Map()
for (const { c } of DOCS) for (const g of c.keys()) IDF.set(g, (IDF.get(g) || 0) + 1)
for (const [g, n] of IDF) IDF.set(g, Math.log((1 + DOCS.length) / (1 + n)) + 1)
function vecteur(c) {
    const v = new Map()
    let norme = 0
    for (const [g, n] of c) {
        const idf = IDF.get(g)
        if (!idf) continue // n-gramme inconnu des fiches : il ne rapproche de rien
        const x = (1 + Math.log(n)) * idf
        v.set(g, x)
        norme += x * x
    }
    norme = Math.sqrt(norme) || 1
    for (const [g, x] of v) v.set(g, x / norme)
    return v
}
for (const d of DOCS) d.v = vecteur(d.c)
function cosinus(a, b) {
    let s = 0
    const [p, g] = a.size < b.size ? [a, b] : [b, a]
    for (const [k, x] of p) { const y = g.get(k); if (y) s += x * y }
    return s
}

/** La fiche la plus proche d'une question : { id, reponse, score, sure }. Aucun appel réseau. */
export function chercherFiche(question) {
    const t = String(question || "")
    const urgente = FICHES.find((f) => f.urgent && f.mots.test(t))
    if (urgente) return { id: urgente.id, reponse: urgente.reponse, score: 1, sure: true }
    const q = vecteur(compter(t))
    const scores = FICHES.map(() => 0)
    for (const d of DOCS) scores[d.i] = Math.max(scores[d.i], cosinus(q, d.v))
    let meilleur = -1, score = 0, avecMot = false
    FICHES.forEach((f, i) => {
        const mot = f.mots.test(t)
        const s = scores[i] + (mot ? BONUS_MOTS : 0)
        if (s > score) { score = s; meilleur = i; avecMot = mot }
    })
    if (meilleur < 0 || score < (avecMot ? SEUIL : SEUIL_SANS_MOT)) return { id: "defaut", reponse: PAR_DEFAUT, score, sure: false }
    return { id: FICHES[meilleur].id, reponse: FICHES[meilleur].reponse, score, sure: true }
}

/** Une réponse sûre à une question, sans internet. */
export function reponseLocale(question) {
    return chercherFiche(question).reponse
}
