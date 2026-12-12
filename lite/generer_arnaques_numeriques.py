"""
Fabrique data/kora_numerique.csv : les arnaques numériques au-delà du paiement mobile.

    python lite/generer_arnaques_numeriques.py
    python lite/entrainer_kora_lite.py          # le fichier est pris automatiquement

Même méthode que notebooks/01_donnees.ipynb : des phrases à trous (SMS, WhatsApp, Facebook,
transcriptions d'appels), remplies au hasard, abîmées comme de vrais messages (abréviations,
sans accents, majuscules, fautes de frappe). Chaque phrase à trous forme un groupe (modele_id) :
la validation croisée groupée ne met jamais la même phrase à trous en entraînement et en test.

Nouvelles catégories (kora_lib.CATEGORIES) :
  faux_emploi          fausse offre d'emploi, mission payée en ligne (likes, avis, tâches)
  faux_investissement  argent qui double, crypto, trading, tontine en ligne
  faux_proche          « c'est moi, nouveau numéro », compte d'un proche piraté, urgence
  faux_colis           colis bloqué, frais de douane, fausse vente en ligne
  chantage             arnaque sentimentale, chantage aux photos (sextorsion)

On ajoute aussi des messages NORMAUX du même monde (vrai entretien d'embauche, vraie livraison,
vrai message de la famille, vrai rendez-vous amoureux…) : sans eux, KORA apprendrait que
« colis » ou « maman » veulent dire « arnaque ».

🔐 Aucune donnée réelle : numéros, noms et liens sont inventés.
"""
import math
import os
import random
import re
import sys

import pandas as pd

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)
from kora_lib import enlever_tons  # noqa: E402

rng = random.Random(2026)
N_PAR_MODELE_ARNAQUE = 25
N_PAR_MODELE_NORMAL = 40

PRENOMS = ["Koffi", "Ablawa", "Sèna", "Mahougnon", "Codjo", "Afiavi", "Rodrigue", "Fifamè", "Sêmèvo",
           "Gildas", "Rachidatou", "Ulrich", "Pélagie", "Romaric", "Bénédicta", "Ange", "Josué", "Grâce",
           "Firmin", "Nadège", "Yao", "Akim", "Inès", "Hervé"]
NOMS_FAMILLE = ["DOSSOU", "HOUNKPATIN", "AHOUANDJINOU", "AGBO", "ZINSOU", "KPADONOU", "SOSSOU",
                "TOSSOU", "GBAGUIDI", "ADJOVI", "HOUNSOU", "AKPLOGAN", "BIO", "SALIFOU", "OROU"]
ETRANGERS = ["James", "David Miller", "Sarah", "Michael", "Anna", "Thomas", "Laura", "Kevin", "Jessica", "Pierre"]
PROCHES = ["maman", "papa", "tonton", "tata", "grand frère", "ma sœur", "mon fils", "ma fille", "cousin"]
PLATEFORMES = ["WhatsApp", "Facebook", "TikTok", "Telegram", "Instagram"]
ENTREPRISES = ["Amazon", "Jumia", "Shein", "Alibaba", "une société canadienne", "une ONG internationale",
               "une société de marketing", "un grand hôtel de Cotonou"]
TRANSPORTEURS = ["DHL", "FedEx", "La Poste du Bénin", "Jumia", "UPS", "Chronopost"]
VILLES = ["Cotonou", "Porto-Novo", "Parakou", "Abomey-Calavi", "Bohicon", "Ouidah", "Natitingou"]
PAYS = ["Canada", "France", "Dubaï", "États-Unis", "Belgique", "Allemagne"]
CRYPTOS = ["Bitcoin", "USDT", "crypto", "forex", "trading"]
OBJETS = ["un iPhone 13", "un Samsung A54", "une télé 55 pouces", "un frigo", "une moto", "un ordinateur portable",
          "une PlayStation 5", "des pagnes wax"]
MARQUES = ["MTN", "Moov", "Celtiis", "Canal+", "Netflix", "Coca-Cola", "Orange", "Jumia", "Shein", "TotalEnergies"]
SITES = ["facebook-securite.xyz", "whatsapp-verif.online", "netflix-paiement.top", "banque-bj-connexion.site",
         "meta-support-help.click", "insta-verif-compte.xyz", "mtn-cadeau.online", "gmail-securite.top"]
DOMAINES = ["dhl-suivi-bj.xyz", "colis-bj.top", "jumia-promo.online", "invest-bj.site", "gain-rapide.click",
            "job-bj.online", "recrutement-afrique.info", "crypto-x2.link", "bit.ly/4kT2pQ", "t.me/investbj"]


def montant():
    v = rng.choice([1000, 2000, 2500, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 50000, 75000, 100000, 150000, 250000, 500000])
    s = rng.random()
    if s < 0.4:
        return f"{v:,}".replace(",", " ")
    if s < 0.6:
        return f"{v:,}".replace(",", ".")
    if s < 0.8:
        return str(v)
    return f"{v // 1000}k"


def numero():
    n = "01" + "".join(str(rng.randint(0, 9)) for _ in range(8))
    s = rng.random()
    if s < 0.4:
        return " ".join(n[i:i + 2] for i in range(0, 10, 2))
    if s < 0.7:
        return "+229 " + n
    return n


def valeurs():
    p = rng.choice(PRENOMS)
    return {
        "prenom": p, "nom": f"{rng.choice(NOMS_FAMILLE)} {p}", "etranger": rng.choice(ETRANGERS),
        "proche": rng.choice(PROCHES), "plateforme": rng.choice(PLATEFORMES), "entreprise": rng.choice(ENTREPRISES),
        "transporteur": rng.choice(TRANSPORTEURS), "ville": rng.choice(VILLES), "pays": rng.choice(PAYS),
        "crypto": rng.choice(CRYPTOS), "objet": rng.choice(OBJETS),
        "marque": rng.choice(MARQUES), "site": ("https://" if rng.random() < 0.5 else "") + rng.choice(SITES),
        "code": str(rng.randint(100000, 999999)), "go": str(rng.choice([5, 10, 20, 50, 100])),
        "montant": montant(), "montant2": montant(), "frais": montant(), "gain": montant(),
        "num": numero(), "id": "".join(rng.choice("0123456789ABCDEF") for _ in range(10)),
        "lien": ("https://" if rng.random() < 0.5 else "") + rng.choice(DOMAINES),
        "heure": f"{rng.randint(7, 21)}h{rng.choice(['00', '15', '30', '45'])}",
        "date": f"{rng.randint(1, 28):02d}/{rng.randint(1, 12):02d}",
        "jours": str(rng.choice([3, 5, 7, 10, 14])), "pourcent": str(rng.choice([20, 30, 50, 100, 200])),
    }


MODELES = {
"faux_emploi": [
    "Bonjour, {entreprise} recrute au Bénin ! Travail à domicile, {gain} FCFA par jour. Frais d'inscription : {frais} FCFA à envoyer au {num}.",
    "Offre d'emploi : agents de saisie, pas de diplôme demandé, salaire {gain} F par semaine. Pour valider ton dossier, paie {frais} F au {num}.",
    "Salut {prenom}, j'ai un petit job pour toi : tu likes des vidéos {plateforme} et tu gagnes {gain} FCFA par jour. Il faut juste activer ton compte avec {frais} F.",
    "Félicitations, votre candidature est retenue chez {entreprise}. Pour la visite médicale et le badge, envoyez {frais} FCFA avant demain.",
    "Mission rémunérée : laisse des avis 5 étoiles sur des hôtels et gagne {gain} F. Rejoins le groupe {plateforme} : {lien}",
    "Recrutement urgent pour le {pays} : visa et billet pris en charge. Il reste seulement les frais de dossier de {frais} FCFA à payer au {num}.",
    "Tu veux gagner {gain} F par jour depuis ton téléphone ? Clique {lien}, inscris-toi et dépose {frais} F pour débloquer tes premières tâches.",
    "Bonjour, je suis le responsable RH de {entreprise}. Ton profil nous intéresse. Envoie ta pièce d'identité et {frais} F pour réserver ton poste.",
    "Tâche du jour terminée ✅ Ton solde est de {gain} FCFA. Pour retirer, recharge d'abord {frais} F, c'est la règle de la plateforme.",
    "Le concours de recrutement de la fonction publique est ouvert. Paye {frais} F au {num} pour recevoir les épreuves à l'avance.",
    "Allô, c'est l'agence de placement. Ton poste de chauffeur à {ville} est confirmé, il faut juste payer {frais} francs pour la formation aujourd'hui.",
    "Job étudiant : copier-coller des textes, {gain} F par jour, payé chaque soir. Inscription {frais} F seulement, places limitées !",
    "On cherche des promoteurs {plateforme}. Partage nos annonces et gagne {gain} FCFA. Pour commencer, achète le kit de démarrage à {frais} F.",
    "Bonne nouvelle {prenom} ! Tu fais partie des 20 sélectionnés pour le stage payé chez {entreprise}. Confirme en envoyant {frais} F de caution.",
    "Une ONG recrute des enquêteurs à {ville}, {gain} F par mois. Les frais de formation de {frais} F sont remboursés au premier salaire.",
    "Travail en ligne sérieux : tu commandes des produits fictifs pour faire monter les ventes et on te rembourse avec {pourcent} % de commission. Premier dépôt {frais} F.",
    "Allô oui, c'est pour l'offre d'emploi. Avant l'entretien, il faut payer l'assurance de {frais} francs par Mobile Money, sinon le poste part à quelqu'un d'autre.",
    "Bourse et emploi au {pays} : inscription ouverte jusqu'à ce soir. Envoie {frais} F et ta photo d'identité au {num} sur WhatsApp.",
    "Tu as été choisi pour tester des applications et gagner {gain} F. Télécharge l'appli sur {lien} et paie l'activation de {frais} F.",
    "Recrutement {entreprise} : 50 postes de vendeurs. Pas d'entretien, il suffit de payer la tenue de travail {frais} F au {num}.",
    "Gagne de l'argent en regardant des pubs ! Niveau 1 : {gain} F par jour. Pour passer au niveau VIP, dépose {frais} F.",
    "Bjr {prenom} c'est la recruteuse, ton contrat est prêt. Il manque juste les frais de légalisation {frais} F, envoie vite stp.",
],
"faux_investissement": [
    "Investis {montant} F aujourd'hui et reçois le double dans {jours} jours. Placement 100 % garanti, déjà 3 000 membres au Bénin !",
    "Bonjour, je suis trader {crypto}. Avec {montant} FCFA je te fais {pourcent} % de bénéfice par semaine. Écris-moi sur {plateforme}.",
    "Doublez votre argent en {jours} jours grâce au {crypto} ! Dépôt minimum {montant} F. Rejoignez-nous : {lien}",
    "Mon frère, j'ai mis {montant} F dans la plateforme et j'ai retiré {gain} F hier. Inscris-toi avec mon lien {lien}, c'est sûr.",
    "Tontine en ligne : tu cotises {montant} F et tu reçois {gain} F dans {jours} jours. Parraine 2 personnes pour toucher plus vite.",
    "Opportunité exclusive : achetez des parts de notre ferme de {crypto} et touchez {pourcent} % d'intérêts chaque mois, sans risque.",
    "Votre compte de trading affiche {gain} FCFA de gains. Pour retirer, payez d'abord les taxes de {frais} F au {num}.",
    "Allô, c'est le conseiller financier. On a un placement garanti par l'État : tu mets {montant} francs et dans un mois tu as {gain}.",
    "🔥 Bonus spécial ce soir : tout dépôt de {montant} F rapporte x3 avant minuit. Envoie au {num} et envoie la capture.",
    "Je te fais entrer dans le groupe VIP {crypto}. Signaux gagnants tous les jours, {pourcent} % assurés. Accès : {frais} F seulement.",
    "Placement immobilier au {pays} : achetez une part à {montant} F et recevez un loyer de {gain} F par mois sans rien faire.",
    "Ton investissement est bloqué à cause d'une erreur. Pour le débloquer et récupérer tes {gain} F, dépose encore {frais} F.",
    "La plateforme est sérieuse, regarde les captures des retraits 👇 Commence avec {montant} F et tu verras tes gains en {jours} jours.",
    "Bonjour {prenom}, je suis {etranger}, investisseuse. Je peux t'apprendre à gagner {gain} F par semaine avec le {crypto}. Commence avec {montant} F.",
    "Système de multiplication : tu envoies {montant} F, la machine te renvoie {gain} F dans 24 h. Pas de perte possible.",
    "Rejoins le club des millionnaires de {ville} : {montant} F de cotisation et tu gagnes sur chaque personne que tu fais entrer.",
    "Félicitations, tu es éligible au programme d'investissement présidentiel. Dépose {montant} F pour recevoir {gain} F de rendement.",
    "Ma tante a acheté une machine qui imprime des billets, il faut juste {montant} F pour les produits. On partage moitié-moitié.",
    "Achète des actions {entreprise} à partir de {montant} F, rendement {pourcent} % par mois garanti. Paiement Mobile Money au {num}.",
    "Allô, ton parrain t'a inscrit au plan épargne {crypto}. Pour activer ton compte et recevoir les intérêts, envoie {frais} francs aujourd'hui.",
    "Dernière chance : la plateforme ferme les inscriptions ce soir. {montant} F aujourd'hui = {gain} F dans {jours} jours.",
    "Mets ton argent chez nous au lieu de la banque : {pourcent} % par mois, retrait quand tu veux. Contacte-nous sur {plateforme}.",
],
"faux_proche": [
    "Salut c'est moi {prenom}, j'ai changé de numéro. Enregistre celui-ci. Tu peux m'envoyer {montant} F ? Je te rembourse demain.",
    "{proche} c'est moi, mon téléphone est gâté, j'écris avec le numéro d'un ami. Envoie-moi {montant} F vite sur ce numéro stp.",
    "Bonsoir, c'est {prenom}. Je suis à l'hôpital à {ville}, on demande {montant} F avant de me soigner. Envoie au {num}, ne dis rien à maman.",
    "Allô {proche}, c'est moi, je ne peux pas parler, la police m'a arrêté. Il faut {montant} francs pour me libérer, envoie vite à ce numéro.",
    "Coucou, c'est {prenom} sur mon nouveau WhatsApp. Je suis coincé à la frontière, envoie {montant} F au {num}, je t'explique après.",
    "C'est moi ton fils, j'ai perdu mon téléphone. Envoie {montant} F sur ce numéro, c'est urgent, je t'appelle ce soir.",
    "Bjr {proche}, c'est {prenom}. Mon compte Mobile Money est bloqué, envoie {montant} F au numéro de mon ami {num} stp.",
    "{prenom} ici. J'ai un gros problème, je ne peux pas t'appeler. Envoie-moi {montant} F tout de suite et efface ce message.",
    "Allô, je suis le médecin de garde. Votre {proche} a eu un accident à {ville}. Il faut payer {montant} francs pour l'opération maintenant.",
    "Salut, c'est {prenom}, j'écris depuis le compte {plateforme} de ma sœur. Tu peux m'avancer {montant} F ? Mon numéro ne marche plus.",
    "Bonjour, je vous écris de la part de votre {proche}, il est bloqué à l'aéroport. Envoyez {montant} F pour ses frais au {num}.",
    "C'est moi {prenom}, enregistre mon nouveau numéro. Au fait, tu as reçu un code par SMS ? Je l'ai envoyé chez toi par erreur, renvoie-le moi.",
    "{proche} stp aide-moi, je dois payer {montant} F pour mes examens avant midi sinon on me renvoie. Envoie sur ce numéro, le mien est hors service.",
    "Bonsoir, c'est ton cousin {prenom} du {pays}. J'ai envoyé un colis pour toi, il faut juste {frais} F pour le dédouaner, envoie au {num}.",
    "Allô {proche} ? C'est moi… je pleure… on m'a volé mon sac à {ville}. Envoie {montant} francs à ce numéro pour que je rentre.",
    "Hello c'est {prenom} ! J'ai besoin d'un petit service rapide, envoie {montant} F au {num}, c'est le numéro de mon patron. Je te rembourse lundi.",
    "C'est moi ta fille, j'ai un nouveau numéro. Ne m'appelle pas, je suis en cours. Envoie juste {montant} F pour le transport stp.",
    "Bonjour, ici le directeur de l'école de votre enfant. Il a un problème grave, payez {montant} F au {num} avant ce soir.",
    "Mon frère c'est {prenom}, mon numéro a été piraté hier. Si quelqu'un te demande de l'argent avec l'ancien, ignore. Moi j'ai besoin de {montant} F sur celui-ci.",
    "{proche}, c'est urgent, envoie {montant} F sur ce numéro, je suis dans un taxi et je n'ai pas de quoi payer. Pas le temps d'appeler.",
    "Allô, c'est ton oncle du village, je suis sur le numéro d'un voisin. Il faut {montant} francs pour l'enterrement demain, envoie vite.",
],
"faux_colis": [
    "{transporteur} : votre colis {id} est bloqué en douane. Payez {frais} FCFA de frais de dédouanement sur {lien}.",
    "Votre colis n'a pas pu être livré à {ville}. Confirmez votre adresse et réglez {frais} F de frais de livraison ici : {lien}",
    "Bonjour, vous avez un colis du {pays} en attente. Envoyez {frais} F au {num} pour la livraison à domicile.",
    "Vente flash : {objet} à {montant} F seulement ! Paiement d'avance par Mobile Money au {num}, livraison sous 48 h.",
    "Je vends {objet} presque neuf à {montant} F. Envoie l'avance de {frais} F et je t'envoie le colis par taxi-moto.",
    "Allô, c'est le livreur. J'ai votre colis, mais il faut payer {frais} francs de frais de douane avant que je vienne. Envoyez sur mon numéro.",
    "{transporteur} : dernier avis avant retour de votre paquet à l'expéditeur. Frais de stockage : {frais} F à payer avant {heure}.",
    "Félicitations, vous avez gagné {objet} sur notre page {plateforme} ! Payez seulement {frais} F de livraison au {num}.",
    "Bonjour, l'article {objet} que vous avez commandé est prêt. Il faut d'abord payer la totalité ({montant} F) avant l'envoi, pas de paiement à la livraison.",
    "Votre colis contient de l'argent et des bijoux de la part de {etranger}. La douane demande {frais} F pour le libérer.",
    "Boutique en ligne {plateforme} : {objet} original à moitié prix, stock limité. Paie {montant} F au {num} et envoie la capture.",
    "Alerte {transporteur} : un paiement de {frais} F est requis pour reprogrammer votre livraison. Cliquez sur {lien}",
    "J'ai bien reçu ton paiement mais le colis est bloqué au port. Envoie encore {frais} F pour les papiers et je te l'envoie demain.",
    "Bonjour, je suis à l'étranger et je vends ma voiture à {montant} F. Le transporteur vous la livre après paiement de {frais} F au {num}.",
    "Votre commande Jumia {id} est en attente de paiement. Payez {montant} F au {num} pour éviter l'annulation.",
    "Allô ? Vous avez un colis à la poste depuis un mois. Si vous ne payez pas {frais} francs aujourd'hui, il sera détruit.",
    "Super promo {objet} à {montant} F ! Contacte le vendeur sur WhatsApp {num}, paiement d'abord, on ne rencontre pas.",
    "Ton colis est arrivé à {ville} mais l'adresse est incomplète. Mets à jour tes infos et ta carte bancaire sur {lien}",
    "Je suis le vendeur du {objet}. Comme tu es loin, paie la moitié ({montant} F) maintenant, l'autre moitié à la réception.",
    "Livraison gratuite de {objet} offert par {entreprise} pour son anniversaire. Seulement {frais} F de frais d'emballage à envoyer.",
],
"chantage": [
    "Bonjour mon amour, je suis {etranger}, militaire au {pays}. Je veux venir te voir mais il me manque {montant} F pour le billet. Aide-moi 💕",
    "Bébé, je t'ai envoyé un colis avec des cadeaux et de l'argent. La douane demande {frais} F, peux-tu payer ? Je t'aime ❤️",
    "J'ai enregistré notre appel vidéo. Si tu n'envoies pas {montant} F au {num} avant ce soir, j'envoie la vidéo à tous tes contacts {plateforme}.",
    "J'ai tes photos intimes. Paye {montant} F sinon je les publie sur {plateforme} et je les envoie à ta famille.",
    "Mon cœur, depuis qu'on parle sur {plateforme} je ne pense qu'à toi. Ma mère est malade, peux-tu m'envoyer {montant} F ? Je te rendrai tout.",
    "Je sais ce que tu fais en ligne. J'ai piraté ton téléphone et j'ai des vidéos de toi. {montant} F en Bitcoin ou je diffuse tout.",
    "Salut beauté 😍 je suis {etranger}, je vis au {pays}. Je veux t'épouser et t'envoyer {gain} euros, il faut juste payer {frais} F de frais de transfert.",
    "Si tu ne me donnes pas {montant} F, je montre nos messages et nos photos à ton mari / ta femme. Tu as jusqu'à demain.",
    "Chérie, je suis bloqué à l'aéroport de {ville} avec ton cadeau. Ils veulent {frais} F, envoie vite sur ce numéro sinon je repars.",
    "Envoie-moi une photo de toi sans habits, après je t'envoie {gain} F, c'est promis 😘",
    "Tu as envoyé des photos à une mineure, la police va venir chez toi. Pour arrêter la plainte, paye {montant} F au {num}.",
    "Mon amour, j'ai un héritage de {gain} dollars mais le notaire demande {frais} F. Aide-moi et on partagera tout ensemble.",
    "Allô, c'est le commissaire. Une jeune fille a porté plainte contre toi pour les vidéos. Si tu payes {montant} francs, on classe l'affaire.",
    "Je t'aime trop, mais pour qu'on se voie il faut que tu m'envoies {montant} F pour le passeport. Ne dis rien à personne.",
    "J'ai fait des captures de ta webcam. Dernier avertissement : {montant} F ou la vidéo part sur {plateforme} dans 24 h.",
    "Bonsoir {prenom}, on s'est rencontrés sur {plateforme}. Je suis infirmière au {pays}, j'ai besoin de {montant} F pour renouveler mon visa et venir te voir.",
    "Si tu bloques mon numéro, j'envoie tes photos à tout le monde. Envoie {montant} F maintenant et j'efface tout.",
    "Bébé, mon compte bancaire est bloqué au {pays}. Envoie-moi {montant} F pour le débloquer, je te renvoie le double demain ❤️",
    "Tu me plais beaucoup. Pour qu'on parle en vidéo, recharge mon crédit de {montant} F au {num}, je n'ai plus d'unités 🥺",
    "Paye {montant} F ou ta vie est finie : tes amis, ton travail, ta famille verront tout. Je ne plaisante pas.",
],
"demande_code": [
    "Salut {prenom}, je t'ai envoyé un code à 6 chiffres par erreur sur ton numéro, tu peux me le renvoyer stp ? C'est urgent.",
    "Bonjour, c'est le support {plateforme}. Pour sécuriser votre compte, communiquez-nous le code de vérification reçu par SMS.",
    "Mon frère, j'ai changé de téléphone et {plateforme} envoie le code sur ton numéro. Envoie-moi vite les chiffres que tu as reçus.",
    "Cc {prenom} 😊 je participe à un concours, tu vas recevoir un code par SMS, transfère-le moi pour que je vote stp.",
    "Votre compte {plateforme} sera supprimé dans 24 h. Répondez avec le code reçu par SMS pour confirmer que vous êtes le propriétaire.",
    "Je suis admin du groupe {plateforme} de la famille, on fait une vérification. Envoie-moi le code que tu viens de recevoir.",
    "Bjr, c'est le service client de la banque. Pour annuler la transaction suspecte, lisez-moi le code de validation reçu.",
    "Allô {prenom}, c'est {proche}. Un code va arriver sur ton téléphone, c'est pour moi, renvoie-le moi sans le lire à personne.",
    "Pour activer la double vérification de votre compte {plateforme}, envoyez le code {code} que vous avez reçu à ce numéro.",
    "Tu as reçu un code Gmail ? Donne-le moi, je me suis trompé de numéro en créant mon compte.",
],
"compte_bloque": [
    "Votre compte {plateforme} a été signalé pour violation des règles. Confirmez votre identité ici sous 24 h, sinon il sera supprimé : {site}",
    "Meta Support : votre page a reçu une réclamation de droits d'auteur. Faites appel en vous connectant sur {site}",
    "Netflix : votre paiement a échoué et votre abonnement est suspendu. Mettez à jour votre carte sur {site}",
    "Alerte sécurité : une connexion inconnue à votre compte {plateforme} depuis le {pays}. Si ce n'est pas vous, cliquez {site} et entrez votre mot de passe.",
    "Votre banque : votre accès en ligne est bloqué. Reconnectez-vous avec vos identifiants pour le débloquer : {site}",
    "Votre boîte Gmail est pleine, vos messages seront perdus. Connectez-vous ici pour obtenir plus d'espace : {site}",
    "Votre compte {plateforme} va être désactivé car il n'est pas vérifié. Obtenez le badge bleu gratuit sur {site}",
    "WhatsApp : votre compte expire aujourd'hui. Renouvelez-le gratuitement en vous connectant sur {site}",
    "Avis important : votre carte SIM sera bloquée faute d'identification. Renseignez vos informations et votre code secret sur {site}",
    "Quelqu'un a essayé de pirater ton compte {plateforme}. Change ton mot de passe tout de suite en passant par ce lien : {site}",
],
"faux_gain": [
    "{marque} fête ses 20 ans ! Réponds à 3 questions et gagne {objet}. Partage à 10 groupes {plateforme} pour valider : {site}",
    "Cadeau {marque} : {go} Go d'internet gratuits pour tous les Béninois. Clique {site} avant ce soir.",
    "Félicitations ! Tu es le visiteur gagnant du jour. Récupère ton {objet} sur {site}, il reste 3 lots.",
    "{marque} offre {gain} F à chaque abonné pour Noël. Inscris-toi ici et partage le message : {site}",
    "Promo {marque} : tourne la roue et gagne {objet}. Frais de livraison seulement {frais} F à payer en ligne : {site}",
    "Tu as été tiré au sort pour le grand jeu {plateforme} ! Pour recevoir ton lot de {gain} F, entre tes informations sur {site}",
    "Le gouvernement offre {gain} F à chaque jeune. Inscris-toi vite avec ton numéro et ton code secret : {site}",
    "Forfait gratuit : {go} Go offerts par {marque} pour la fête. Active-le en envoyant le message à 15 amis puis clique {site}",
    "Bravo, ton numéro a gagné le tirage {marque} ! Pour débloquer ton cadeau de {gain} F, paie {frais} F de frais au {num}.",
    "Jeu concours {plateforme} : likez, partagez et gagnez {objet}. Confirmez votre participation en vous connectant ici : {site}",
],
"legitime": [
    "Votre code de vérification {plateforme} est {code}. Ne le partagez avec personne.",
    "Nouvelle connexion à votre compte {plateforme} depuis un téléphone Android à {ville}. Si c'est vous, aucune action n'est nécessaire.",
    "{marque} : votre forfait internet de {go} Go a été activé. Validité {jours} jours.",
    "Netflix : votre abonnement a bien été renouvelé. Merci et bon visionnage !",
    "Salut {prenom}, je t'ai ajouté au groupe {plateforme} de la promo, on partage les cours là-bas.",
    "Ton mot de passe {plateforme} a bien été modifié. Si tu n'as rien fait, ouvre l'application et sécurise ton compte.",
    "{marque} : merci pour votre recharge de {montant} F. Votre solde est à jour.",
    "Bonjour {prenom}, suite à votre candidature, nous vous invitons à un entretien le {date} à {heure} dans nos bureaux de {ville}. Merci de confirmer votre présence.",
    "Bonjour, votre CV a bien été reçu. Nous vous contacterons si votre profil correspond à un poste. Le recrutement est gratuit.",
    "Salut {prenom}, la boutique cherche un vendeur pour le week-end, payé {montant} F la journée. Passe me voir demain à {heure} si ça t'intéresse.",
    "Rappel : la réunion d'équipe est déplacée au {date} à {heure}. Merci d'apporter le rapport du mois.",
    "Votre salaire de {montant} FCFA a été viré sur votre compte. Bon week-end, la direction.",
    "{transporteur} : votre colis {id} est disponible à l'agence de {ville}. Présentez une pièce d'identité pour le retirer.",
    "Jumia : votre commande {id} sera livrée demain entre 9h et 12h. Paiement à la livraison.",
    "Bonjour, je suis le livreur Gozem, je suis devant le portail avec votre commande.",
    "Votre colis {id} a été remis à {prenom} le {date} à {heure}. Merci de votre confiance.",
    "Bonjour, l'article {objet} est toujours disponible. Tu peux passer le voir à la boutique de Dantokpa et payer sur place.",
    "Ta commande est prête, tu peux venir la récupérer au magasin quand tu veux. Paiement en caisse.",
    "Maman, je suis bien arrivé à {ville}. Je t'appelle ce soir après le travail.",
    "{proche}, n'oublie pas la réunion de famille dimanche à {heure} chez tonton.",
    "C'est {prenom}, j'ai bien reçu les {montant} F que tu m'as envoyés, merci beaucoup 🙏",
    "Papa, je t'appelle tout à l'heure pour les frais de scolarité, on en parle au téléphone.",
    "Salut {prenom}, tu es où ? On t'attend au maquis depuis {heure} 😂",
    "Bonne nuit mon cœur, on se voit demain à {heure} comme prévu 😘",
    "Tu me manques. Appelle-moi quand tu sors du boulot, je suis à la maison.",
    "Joyeux anniversaire {prenom} ! Que Dieu te bénisse, on fête ça samedi.",
    "Tontine du quartier : la réunion est samedi à {heure} chez {prenom}. Pense à ta cotisation.",
    "Votre dépôt à terme de {montant} FCFA arrive à échéance le {date}. Passez en agence pour le renouveler.",
    "Rappel : votre crédit scolaire de {montant} F sera prélevé le {date} sur votre compte. Pour toute question, contactez votre agence.",
    "La coopérative informe ses membres que l'assemblée générale aura lieu le {date} à {heure} à {ville}.",
    "Salut, la vidéo de la fête est sur le groupe {plateforme}, regarde quand tu as le temps 😄",
    "Bonjour {prenom}, ton nouveau numéro c'est bien celui-ci ? Je l'enregistre. On se voit au mariage samedi.",
    "Ton colis est arrivé à la gare routière de {ville}. Viens le chercher avec ton ticket, le chauffeur part à {heure}.",
    "Le cours de demain commence à {heure}. Apportez vos cahiers et le livre de lecture.",
    "Votre rendez-vous à la clinique est confirmé pour le {date} à {heure}. Merci d'arriver 15 minutes avant.",
    "Je suis en route, j'arrive dans 10 minutes. Garde-moi une place.",
    "Merci pour ta commande ! Ton {objet} sera prêt jeudi, tu paies à la livraison.",
],
}

ABREVIATIONS = [("s'il vous plaît", "svp"), ("s'il te plaît", "stp"), ("vous", "vs"), ("bonjour", "bjr"),
                ("bonsoir", "bsr"), ("merci", "mrc"), ("c'est", "c"), ("aujourd'hui", "ajd"),
                ("beaucoup", "bcp"), ("numéro", "num"), ("message", "msg"), ("pour", "pr"), ("toujours", "tjrs")]
EMOJIS = ["🙏", "😊", "‼️", "🎉", "💰", "⚠️", "📲", "😭", "🔥", "❤️"]


def faute_de_frappe(texte):
    mots = texte.split()
    i = rng.randrange(len(mots))
    m = mots[i]
    if len(m) > 3:
        j = rng.randrange(len(m) - 1)
        mots[i] = m[:j] + m[j + 1] + m[j] + m[j + 2:]
    return " ".join(mots)


def varier(texte):
    t = texte
    if rng.random() < 0.35:
        for long, court in ABREVIATIONS:
            if rng.random() < 0.6:
                t = re.sub(rf"\b{re.escape(long)}\b", court, t, flags=re.I)
    if rng.random() < 0.30:
        t = enlever_tons(t)
    r = rng.random()
    if r < 0.10:
        t = t.upper()
    elif r < 0.35:
        t = t.lower()
    if rng.random() < 0.20:
        t = t + " " + rng.choice(EMOJIS)
    if rng.random() < 0.12:
        t = faute_de_frappe(t)
    if rng.random() < 0.10:
        t = t.replace(".", "").replace(",", "")
    return t


def generer():
    lignes = []
    for cat, liste in MODELES.items():
        n = N_PAR_MODELE_NORMAL if cat == "legitime" else N_PAR_MODELE_ARNAQUE
        ids = list(range(len(liste)))
        rng.shuffle(ids)
        n_test, n_val = math.ceil(0.20 * len(ids)), math.ceil(0.15 * len(ids))
        split = {i: "test" for i in ids[:n_test]}
        split.update({i: "val" for i in ids[n_test:n_test + n_val]})
        split.update({i: "train" for i in ids[n_test + n_val:]})
        for i, modele in enumerate(liste):
            for _ in range(n):
                lignes.append({"texte": varier(modele.format(**valeurs())), "categorie": cat,
                               "modele_id": f"num_{cat}_{i:02d}", "split": split[i], "langue": "fr", "source": "synthetique"})
    return pd.DataFrame(lignes).drop_duplicates(subset="texte").reset_index(drop=True)


if __name__ == "__main__":
    df = generer()
    sortie = os.path.join(RACINE, "data", "kora_numerique.csv")
    df.to_csv(sortie, index=False)
    print(df["categorie"].value_counts().to_string())
    print(f"✅ {os.path.relpath(sortie, RACINE)} : {len(df)} messages, {df['modele_id'].nunique()} phrases à trous")
