# Journal des versions de KORA-lite

Une seule version pour tout le projet : celle de `package.json`. L'application web, l'application Android, le modèle (`web/kora_lite.json`) et le cache hors ligne portent le même numéro. `tests/test_version_unique.py` vérifie qu'aucun fichier n'a été oublié.

Pour publier une nouvelle version : changer le numéro dans `package.json`, `desktop/Cargo.toml`, `web/kora_lite.json`, `web/sw.js` et `web/index.html`, puis lancer `python lite/empreinte_modele.py` (le test indique ce qui manque), ajouter une section ici, puis envoyer sur `main`. Le workflow GitHub **« Publier une version »** se lance tout seul et crée la version GitHub avec l'APK Android signée et KORA Dev pour Windows. Les téléphones la proposent ensuite à la mise à jour.

## [Non publié]

### Sur PC, KORA devient KORA Dev, un agent de programmation en Rust
- **Une appli de conversation aux couleurs de KORA** : thème clair lavande, violet KORA, police Plus Jakarta Sans (comme l'appli web), mascotte Korachoupi. Barre de gauche avec Nouvelle conversation (Ctrl+N), recherche, projets et leurs conversations, état du modèle et Réglages ; accueil « Que construit-on aujourd'hui ? » avec idées de demandes ; zone de saisie avec puces projet / modèle / mode d'accord et ＋ pour joindre un fichier.
- **Dans le fil** : les actions de l'agent regroupées dans une carte (« 3 actions » : Lu, Modifié, Lancé…, avec Ouvrir), et **la demande d'accord directement dans la conversation** (changement en rouge / vert, Autoriser / Toujours pour cette session / Refuser), au lieu d'une fenêtre qui bloque tout.
- **Les conversations sont gardées** sur le disque et se rouvrent d'un clic, rangées par projet.
- **Les animations de KORA** (même courbe et mêmes durées que l'appli web) : les messages montent dans le fil, la demande d'accord arrive d'un seul mouvement, les panneaux glissent, trois points quand KORA réfléchit, pouls d'attente, roue des actions en cours ; Korachoupi respire et fait ses petits gestes sur l'accueil. **Moins d'animations** dans Réglages coupe tout.
- Fichiers (arbre + éditeur) et terminal s'ouvrent à la demande depuis l'en-tête de la conversation.
- **Éditeur de code intégré** : arbre des fichiers, onglets avec coloration syntaxique, numéros de ligne, Ctrl+S, ● pour les fichiers modifiés ; terminal.
- **L'éditeur suit l'agent** : un fichier écrit ou modifié par l'agent s'ouvre dans un onglet ; les onglets ouverts se rechargent quand le fichier change sur le disque, sans jamais écraser une modification en cours (bandeau « Reprendre la version du disque » / « Garder ma version »). Rappel des fichiers non enregistrés avant d'écrire à l'agent, avec « Tout enregistrer ».
- **L'appli Windows est entièrement réécrite en Rust** (`desktop/`, fenêtre egui) et change de rôle : ce n'est plus le détecteur d'arnaques (retiré du PC, il reste sur le téléphone et le web), mais **un agent de développement**. On choisit un dossier de projet et on lui écrit ce qu'on veut ; il lit, cherche, modifie les fichiers et lance des commandes jusqu'à ce que ce soit fait.
- **Six outils** : lire, lister, chercher (sans accord) ; écrire, modifier, lancer une commande (avec l'accord de la personne à chaque fois : Autoriser, Toujours pour cette session, Refuser). Le changement d'un fichier est montré en rouge / vert avant d'accepter. Bouton **Arrêter** (coupe aussi la commande en cours et ce qu'elle a lancé). Les chemins qui sortent du dossier de travail sont refusés.
- **Le modèle** : protocole compatible OpenAI avec outils ; par défaut le modèle **`kora`** sur `http://localhost:11434/v1` (Ollama). Adresse, modèle, clé d'API et test de connexion dans Réglages. KORA-lite ne sait pas coder : il faut un modèle de langage pour le code servi sous le nom « kora ».
- Un seul exécutable `KORA-dev-<version>-Windows.exe`, sans installation, runtime C intégré. Rendu par la carte graphique, avec repli automatique en OpenGL.
- Tests Rust (`cargo test`, 29 tests) : outils, onglets et arbre des fichiers, conversations gardées, animations, boucle complète de l'agent avec un faux modèle, vraie requête HTTP. Construit et testé sous Windows par la CI.
- La bulle KORA et la vérification d'écran sur PC sont retirées avec l'appli Electron. La mise à jour automatique préparée pour celle-ci est gardée dans l'historique (commit `1ef040f`), non publiée.

## [1.0.17] — 2026-12-12

### Connexion : deux corrections
- **Après le mode avion, l'indicateur pouvait rester sur « Hors ligne »** : une vérification de connexion terminée tout de suite restait marquée « en cours » et bloquait les suivantes. Corrigé.
- Quand le téléphone signale lui-même qu'il n'a aucun réseau (mode avion), KORA le croit sans faire de requête ; seul « connecté » est vérifié.

### KORA se présente comme un détecteur d'arnaques numériques
- Les textes de l'appli ne parlent plus seulement de Mobile Money : KORA repère **les arnaques numériques et les comportements suspects** (message, capture, appel). Changés : la carte d'accueil, « qui es-tu ? », le catalogue des arnaques, « À propos », la description de l'appli (page, manifeste, `package.json`, README).
- Les exemples et le catalogue ajoutent les nouvelles arnaques (voir ci-dessous) aux faux agents, faux dépôts, faux gains, demandes de code et comptes « bloqués ».

### KORA-lite réentraîné sur les arnaques numériques (10 catégories)
- **Cinq nouvelles catégories** : fausse offre d'emploi / mission payée, faux investissement / argent qui double, faux proche / compte piraté qui demande de l'argent, faux colis / fausse vente en ligne, arnaque sentimentale / chantage. Chacune a son nom, son conseil (le chantage renvoie vers la police) et ses signaux dans `kora_lib.py`.
- **Arnaques aux comptes en ligne**, ajoutées aux catégories existantes : vol de compte WhatsApp/Facebook en demandant le code reçu par SMS (demande de code), faux liens de connexion Facebook, Netflix, banque, Gmail (compte bloqué), faux cadeaux de marque et faux forfaits internet gratuits (faux gain). Avec leurs contreparties normales : vrais SMS de code, alertes de connexion, forfaits activés.
- Nouvelles données : `data/kora_numerique.csv` (4 566 messages, 172 phrases à trous), produites par `python lite/generer_arnaques_numeriques.py`. Au total 9 908 messages synthétiques, 314 modèles.
- Entraînement : la classe « normal » pèse 2 fois plus (`KORA_POIDS_NORMAL`), sinon les fausses alertes doublaient sur les vrais messages ; modèle élagué à 6 000 n-grammes (`KORA_NGRAMMES`) : **484 Ko**, toujours sous 500 Ko.
- **Vrais messages** (validation croisée groupée) : 87,4 % des arnaques détectées pour 6,1 % de fausses alertes au seuil 50 %, 70,1 % pour 2,2 % au seuil 70 %, AUC 0,970. Version 1.0.16 : 90,8 % / 6,1 % et 72,4 % / 1,7 %, AUC 0,965. Les vrais messages sont surtout des arnaques Mobile Money ; sur les nouvelles arnaques (formulations jamais vues), la détection passe par exemple de 70 % à 100 % pour le chantage et de 81 % à 96 % pour les faux colis (seuil 50 %). Seuils 0,5 / 0,7 inchangés.
- Distillation : `paquet.py` lit les catégories dans la configuration du modèle, `commun.py` inclut les nouvelles données ; le cerveau de test (`tests/cerveau_test`) est régénéré avec les 10 catégories.

### Retour au design d'origine, en-tête et discussion allégés
- Le thème violet d'origine revient (le « design épuré » est retiré).
- **En-tête** : plus aucun texte ; les lignes « KORA lite », « Prêt à vérifier », « Modèle non conversationnel » et « En ligne » ne s'affichent plus (elles restent lues par les lecteurs d'écran). La connexion reste signalée par les messages « Connexion rétablie… » / « Tu es hors connexion… » et par le bandeau « Hors connexion » au-dessus de la saisie.
- **Discussion** : la mascotte quitte le bas à gauche et se place **en haut, au centre** de l'en-tête ; la toucher ouvre toujours son menu. La barre de saisie prend toute la largeur.
- **Nouvel accueil** : la mascotte, en grand en haut, regarde la barre de saisie ; dessous, « Un message te paraît louche ? » et les propositions (vérifier un message, une capture…) en pilules.
- **Barre de saisie qui s'agrandit** : compacte au repos ; quand on écrit, le texte passe en haut et les boutons « + », **KORA-lite** (le modèle d'IA, toucher pour une explication), micro et envoyer passent en dessous.
- **Mascotte plus vivante** : plus d'ombre noire sous elle dans l'appli ; au repos, elle enchaîne des gestes et expressions (regarde d'un côté puis de l'autre, penche la tête, sautille, sourit, s'étonne, petit cœur, danse) et tourne la tête **à gauche comme à droite**. Rien de tout ça si « moins d'animations » ou mouvements réduits.
- Bug corrigé : pendant son fondu, l'écran de démarrage captait encore les touchers (le premier toucher sur une proposition pouvait être perdu).
- **Nouvelle disposition** (couleurs, police et mascotte de KORA inchangées) :
  - en haut : le bouton menu à gauche ; la langue et « Nouvelle conversation » à droite, en boutons ronds ;
  - la discussion se pose sur une grande feuille blanche aux coins arrondis ;
  - barre de saisie en pilule avec un **« + »** à gauche, qui ouvre le menu Envoyer une capture / Partager mon écran / Suivre un appel / Écrire un message / Partager depuis une autre appli (la mascotte l'ouvre aussi) ;
  - **plus de barre du bas** sur téléphone : Mes vérifications, Les arnaques courantes, Paramètres et À propos sont dans le menu (bouton en haut à gauche) ; le crayon « Nouvelle conversation » ramène à l'accueil. La barre latérale reste sur grand écran.

### Finition du design (méthode « polish » du design-toolkit)
- **Bug corrigé : après une vérification, la barre de saisie restait haute** (deux lignes vides) : le texte d'aide passait de « Colle le message à vérifier… » à « Écris à KORA… » sans que la hauteur soit recalculée.
- Menu de la mascotte : un voile sombre derrière ses boutons, qui ne se mêlent plus aux messages du fil ; boutons de 48 px.
- Carte de verdict : la couleur du risque fait tout le tour de la carte, au lieu d'une bande en haut qui se heurtait aux coins arrondis.
- « Comment KORA a décidé » : chevron aux couleurs de l'appli au lieu du triangle du navigateur, zone tactile de 44 px ; bouton « Écouter » à 44 px (avant 34).
- Accueil de bienvenue : seulement « Modèle non conversationnel » sous le nom, sans l'état ni le réseau ; textes de l'en-tête à 12 px minimum ; chiffres alignés.

## [1.0.16] — 2026-12-11

### La connexion est vraiment détectée
- **Bug corrigé : KORA disait « Hors ligne » alors que le téléphone était connecté.** La ligne s'affichait dès que le service en ligne (Space) ne répondait pas, ou selon `navigator.onLine`, qui se trompe souvent dans la WebView. Maintenant, KORA vérifie lui-même la connexion par une petite requête sans aucune donnée (`huggingface.co/favicon.ico`), au démarrage, au retour dans l'appli, à chaque changement de réseau, puis toutes les minutes (toutes les 15 s quand on est hors connexion).
- **Indicateur dans l'en-tête** : « ● En ligne » (vert) ou « ● Hors ligne » (rouge), et un message à chaque changement : « Connexion rétablie… » / « Tu es hors connexion. La vérification marche quand même. »
- Le bandeau au-dessus de la saisie dit la vraie raison : « Hors connexion » seulement sans internet ; connecté mais Space muet : « Tu es connecté, mais le service en ligne de KORA ne répond pas pour l'instant ».

### KORA-lite se présente comme un modèle non conversationnel
- **« Modèle non conversationnel »** sous « Prêt à vérifier », dans l'en-tête.
- **Carte animée à chaque essai de bavardage** (bonjour, coucou, « comment tu vas ? », question hors sujet) : une petite carte superposée rejoue une mini-animation : on tape « Coucou, bonjour, comment tu vas ? », KORA apparaît, une barre rouge barre le message, une croix rouge affiche « Modèle non conversationnel ». Texte : on ne peut pas discuter avec KORA-lite ; pour l'utiliser, lui montrer une capture, un message reçu ou un appel. Boutons : Envoyer une capture, Coller un message reçu, Suivre un appel, Compris (Échap ferme aussi). Sans animation si « moins d'animations » ou mouvements réduits.
- Restent comme avant : « merci », « ok », « qui es-tu ? », et les questions d'aide couvertes par une fiche écrite à la main (`web/reponses.js`). **Changement** : une question sans fiche n'est plus envoyée à l'assistant libre en ligne (Qwen3) ; elle ouvre la carte. Les questions de suivi longues sur un verdict (« pourquoi… », « que faire… ») peuvent encore aller à l'assistant.
- **Assistant libre en ligne (Qwen3) désactivé** pour la production (`ASSISTANT_EN_LIGNE = false` dans `web/config.js`) : le Space gratuit (ZeroGPU) ne garantit pas un service 24h/24. Aucune question n'est plus envoyée à l'assistant ; KORA répond avec ses fiches écrites à la main ou la carte « modèle non conversationnel ». Le fon et la voix fon restent en ligne. Pour le ramener avec un hébergement payant : remettre `true`.
- Test `tests/connexion_non_conv.mjs` (lancé par `python -m pytest tests/`) : en ligne, Wi-Fi sans internet, retour d'internet, mode avion, carte à chaque essai, ce qui n'est pas du bavardage, mouvements réduits. Les tests « aucune requête vers l'extérieur » mettent de côté la sonde de connexion, qui n'envoie aucune donnée.

## [1.0.15] — 2026-12-09

### La mise à jour de l'appli ne bloque plus
- **Bug corrigé : sur l'écran d'accueil, la mascotte recouvrait le bouton « Mettre à jour »** du bandeau de mise à jour : le toucher touchait la mascotte. Le bandeau passe maintenant au-dessus de la mascotte.
- **Téléchargement qui reprend tout seul** (`MiseAJourPlugin.java`) : l'APK passe par le gestionnaire de téléchargements d'Android, qui reprend après une coupure de réseau et continue appli fermée. Avant, une coupure ou 30 secondes sans données faisaient tout échouer, avec « Réessaie ». En secours, l'appli télécharge elle-même, en reprenant là où elle s'est arrêtée (en-tête Range, 6 essais). Empreinte SHA-256 toujours vérifiée ; une APK déjà téléchargée n'est jamais retéléchargée, et elle est effacée une fois installée.
- **Mises à jour automatiques** : la nouvelle version est téléchargée toute seule en Wi-Fi. Elle s'installe par une session `PackageInstaller` : **sans rien demander sur Android 12+** dès que KORA-lite est l'installateur de l'appli (après une première mise à jour faite par lui), au moment où l'on quitte l'appli. Sinon, un bandeau « Installer » (déjà téléchargée, un seul geste) et la confirmation d'Android, obligatoire hors Play Store.
- Après le réglage « autoriser KORA-lite à installer des applis », la mise à jour reprend toute seule au retour dans l'appli (avant : il fallait retoucher le bouton).
- Test `tests/maj_appli.mjs` (lancé par `python -m pytest tests/`) : six scénarios avec un faux Android (installation silencieuse, confirmation, attente du Wi-Fi, autorisation, réseau en panne, déjà à jour). Le Java est compilé par la CI ; **non vérifié sur un vrai téléphone**.
- Pour passer de la 1.0.14 à la 1.0.15, c'est encore le code de la 1.0.14 qui télécharge : voir `ANDROID.md` si ça bloque.

### KORA 100 % téléphone (lot 1 du plan « KORA sans GPU »)
- **Bug corrigé : la lecture des captures ne marchait pas hors ligne** dans l'appli web. Le service worker ne mettait pas Tesseract en cache : en mode avion, une capture donnait « La lecture de l'image a échoué ». `web/sw.js` met maintenant en cache Tesseract, ses deux moteurs (avec et sans SIMD) et les données du français (`fra.traineddata`).
- **Mode hors ligne** (`web/app.js`) : le service en ligne (fon automatique, voix fon, assistant libre, suivi d'appel) est considéré indisponible si `SPACE_FON` est vide, si le téléphone n'a pas de réseau, ou s'il vient de ne pas répondre (pause de 2 minutes). Dans ce cas, KORA ne l'appelle pas et n'attend aucun délai ; une ligne discrète au-dessus de la saisie l'indique : « Hors ligne : la vérification marche. Fon et assistant disponibles avec internet. » Elle disparaît quand le réseau revient.
- **Questions libres sans serveur** : sans le service, KORA répond directement avec ses réponses écrites à la main (`web/reponses.js`), sans le « Je réfléchis… » d'une minute. Avant, avec `SPACE_FON` vide, KORA répondait seulement « Je peux surtout vérifier des messages ».
- Sans le service, les boutons « Voir en fon » et « En fon » sont masqués (les traductions humaines de `web/fon.json` restent utilisées en mode fon).
- **Voix française de secours facultative** (`web/voix.js`) : si le téléphone n'a pas de voix française et que le service est indisponible, KORA ne tente plus `/parler_fr` ; le texte reste affiché.
- **Nouveau test « mode avion »** (`tests/mode_avion.mjs`, lancé par `python -m pytest tests/`) : première visite, puis réseau coupé ; un message collé et une capture d'écran donnent verdict, raisons et conseil, une question reçoit une réponse locale, sans erreur bloquante. Sauté proprement si Playwright n'est pas installé.

### Voix et oreille (lot 5 du plan « KORA sans GPU »)
- **Suivre un appel en français sans serveur, dans l'appli Android.** Avant, l'enregistrement de l'appel partait au service en ligne (`whisper-small`). Maintenant, la reconnaissance vocale du téléphone écoute en continu : préférence pour le pack français hors ligne (`EXTRA_PREFER_OFFLINE`), relance après chaque phrase, texte cumulé (`VoixKoraPlugin` : `demarrerEcouteAppel`, `finirEcouteAppel`, évènement `appel`). Ce que KORA entend s'affiche pendant l'appel, puis viennent les trois questions et le verdict, sans aucun envoi.
- Si la reconnaissance du téléphone ne peut pas démarrer, KORA passe au service en ligne s'il est là, sinon il demande de raconter l'appel. Si elle s'arrête en route (micro coupé pendant l'appel, pack français hors ligne absent…), KORA garde ce qui a déjà été entendu et donne la raison. Dans un navigateur, ou en fon, rien ne change : le service en ligne transcrit.
- **Réponses en fon sans serveur** : `web/fon.json` liste maintenant les 89 phrases fixes de KORA, dont les fiches de l'assistant (avant : 71, sans les fiches). Vérifié avec des traductions de test : une fois traduites par des personnes, ces phrases sont dites en fon sans réseau ni service (aucune requête). **Aucune traduction n'est encore faite** : elles demandent des traducteurs et une relecture par des locuteurs natifs, et aucune traduction automatique n'a été ajoutée.
- **Pour les traducteurs** : `node outils/phrases_fon.mjs` met `fon.json` à jour (les traductions faites sont gardées) et écrit `data/fon_a_traduire.csv` à ouvrir dans un tableur. `--importer FICHIER` reprend la colonne « fon » (virgule ou point-virgule). `--verifier` fait échouer les tests si une phrase manque à `fon.json`.
- **Voix fon, oreille fon, traduction fon ↔ français : restent en ligne.** `mms-tts-fon`, `mms-300m-fongbe` et NLLB sont sous licence non commerciale (CC-BY-NC) : ils ne doivent jamais être livrés dans une version vendue, même dans le téléphone. L'oreille et la traduction sont de toute façon trop lourdes pour un téléphone (300 M à 1,3 milliard de paramètres).
- Sans réseau, l'appli ne cherche plus de mise à jour de l'APK sur GitHub au démarrage.
- Tests : `tests/appel_natif.mjs` (le module avec un faux plugin : phrases successives, dernière phrase coupée, panne du micro, démarrage impossible, durée maximale) et `tests/appel_android.mjs` (Chromium avec un faux pont Android, sans réseau : la bulle lance « Suivre un appel », le texte s'affiche en direct, verdict « Arnaque probable », aucune requête vers le service).
- **Non vérifié sur un vrai téléphone** : le code Android est compilé par la CI, mais le comportement réel dépend des téléphones. Il faut vérifier sur des appareils : le micro reste-t-il disponible pendant un appel en haut-parleur, le pack français hors ligne est-il installé, quelle est la qualité de reconnaissance d'une voix qui sort du haut-parleur.

### Un modèle deux fois plus léger, mis à jour sans changer d'appli (lot 3 du plan « KORA sans GPU »)
- **Modèle élagué : 965 Ko → 472 Ko.** On garde les 10 000 n-grammes au plus fort poids (sur 18 262), on **réentraîne** sur ce vocabulaire (le TF-IDF reste exactement celui du moteur JavaScript), puis on arrondit à 3 décimales. Élagage et arrondi sont faits dans chaque pli de la validation croisée : les métriques sont celles du modèle livré. Les seuils (0,5 suspect, 0,7 arnaque) ne changent pas.
- **Sur les vrais messages** (267) : AUC 0,964 → **0,965** ; au seuil 0,5, détection 89,7 % → 90,8 %, fausses alertes inchangées (6,1 %) ; au seuil 0,7, détection 71,3 % → 72,4 %, fausses alertes 1,1 % → 1,7 % (2 → 3 messages normaux sur 180).
- **Prix à payer, sur les messages synthétiques** : fausses alertes au seuil 0,5 de 12,8 % à 18,8 % (au seuil 0,7 : 3,2 % → 4,0 %), AUC 0,988 → 0,983. Trois critères d'élagage ont été mesurés (plus fort poids, poids × idf, poids × fréquence) : aucun n'évite cette hausse à 10 000 n-grammes. Pour revenir au modèle complet : `NGRAMMES_GARDES = 0` dans `lite/entrainer_kora_lite.py`.
- **Mises à jour du modèle sans mettre à jour l'appli** (`web/maj-modele.js`) : au plus une fois par semaine, en Wi-Fi (jamais avec « économie de données »), KORA lit `web/modele.json` sur la branche `main` (adresse : `MODELE_EN_LIGNE` dans `web/config.js`). Si le modèle est plus récent, KORA le télécharge, vérifie son **empreinte SHA-256**, sa version, son format et un **autotest** (une arnaque évidente doit être détectée, un message normal non). Il sert au démarrage suivant.
- **Retour automatique à l'ancien** : le modèle précédent est gardé. Si le modèle téléchargé est abîmé (empreinte différente) ou rate l'autotest au démarrage, KORA l'efface et revient au précédent, puis au modèle livré avec l'appli. Ce dernier gagne aussi s'il est plus récent (après une mise à jour de l'appli). Après un refus, nouvel essai le lendemain.
- `web/modele.json` (manifeste : version, format, taille, SHA-256) est écrit par `python lite/empreinte_modele.py`, lancé à la fin de l'entraînement. `tests/test_version_unique.py` vérifie qu'il décrit exactement `web/kora_lite.json` et que le modèle pèse moins de 500 Ko.
- La page « À propos » indique le modèle utilisé (version, date, livré avec l'appli ou mis à jour par internet).
- **Vrais messages du Bénin** : tout fichier `data/vrais_messages*.csv` (format de `data/vrais_messages_MODELE.csv`) est maintenant ajouté automatiquement à l'entraînement, comme vrais messages (source `vrai_benin`, poids 5), avec des métriques à part dès 20 messages (et pour le fon écrit, `langue = fon`). Aucun fichier de ce type n'existe encore : le modèle 1.0.15 est entraîné sur les mêmes données qu'avant.
- Tests : `tests/maj_modele.mjs` (16 cas : mise à jour valide, cadence hebdomadaire, empreinte fausse, autotest raté, format inconnu, sans Wi-Fi, modèle abîmé et retour à l'ancien, réseau en panne…). Le test mode avion attend maintenant vraiment la mise en cache : l'attente du lot 1 passait sans attendre (`waitForFunction` n'attend pas une fonction async).

### Cerveau renforcé : construit, mesuré, non adopté (lot 4 du plan « KORA sans GPU »)
- **Résultat : l'élève distillé ne bat pas KORA-lite sur les vrais messages, il n'est donc pas activé** (règle du plan : « ne l'adopter que s'il bat KORA-lite sur les vrais messages »). `CERVEAU_FORT_EN_LIGNE` reste vide dans `web/config.js` : l'appli analyse avec KORA-lite seul, rien ne change pour les utilisateurs. Les seuils (0,5 / 0,7) ne changent pas.
- **Mesure honnête** (`resultats/distillation_mesure.json`) : professeur et élève entraînés **sans aucun vrai message**, puis jugés sur les 267 vrais messages ; KORA-lite entraîné de la même façon sert de référence. AUC : KORA-lite **0,726**, professeur AfroXLMR-large 0,473, élève int8 0,628, moyenne élève + KORA-lite 0,688. Le professeur, affiné sur processeur (2 époques, 72 min, plongements gelés), apprend par cœur les messages synthétiques (perte 0,000) et ne généralise pas aux vrais.
- **Contre-épreuve** (`resultats/distillation_cv.json`) : l'élève entraîné directement avec les vrais messages, sans professeur, en validation croisée groupée 5 plis comme KORA-lite : AUC **0,906** contre **0,965** pour KORA-lite ; la moyenne des deux (0,963) ne fait pas mieux non plus.
- **L'élève tient les cibles de taille et de vitesse** : `Davlan/afro-xlmr-mini` (MIT), vocabulaire réduit de 250 002 à 30 000 jetons, 33,2 M de paramètres, ONNX int8 **33,8 Mo** (fp32 : 132,9 Mo), **9,7 ms** par message (médiane, p95 23,3 ms) sur 1 cœur de serveur. Paquet complet ~61 Mo avec le moteur (Transformers.js 4.3.2, Apache 2.0 ; onnxruntime-web, MIT ; ~27 Mo). Non mesuré sur un vrai téléphone Android.
- **La chaîne reste prête** pour un meilleur professeur (GPU) ou plus de vrais messages : `lite/distillation/` (`professeur.py`, `vocabulaire.py`, `eleve.py`, `eleve_cv.py`, `paquet.py`). Un paquet n'est accepté par l'appli que si son manifeste dit `adopte: true`.
- **Notebook Colab pour le professeur sur GPU** (`notebooks/06_professeur_gpu.ipynb`, T4, ≈ 50 min) : la mesure qui décide, `lite/distillation/cv_professeur.py`, refait **professeur et élève dans chacun des 5 plis** de la validation croisée de KORA-lite (mêmes plis, vrais messages poids 5). Seuls les messages d'entraînement du pli servent ; professeur, élève int8 et KORA-lite notent le pli de test, jamais vu. Le paquet (`--adopte`) n'est fabriqué que si l'élève gagne. Le travail est rangé dans Google Drive (`KORA_DOSSIER_DISTILLATION`) et reprend au pli suivant après une déconnexion. Les scripts utilisent maintenant le GPU s'il est là (float16, tout le professeur affiné, 3 époques) ; sur processeur, rien ne change. Vérifié sur processeur avec un petit professeur (2 plis, reprise comprise).
- **Lancé sur GPU le 11 décembre 2026** (Colab, Tesla T4, 5 plis, ≈ 5,8 min de professeur et 1,8 min d'élève par pli) : `resultats/distillation_cv_professeur.json`. AUC sur les 267 vrais messages : **KORA-lite 0,965**, professeur AfroXLMR-large 0,942, élève fp32 0,947, élève int8 (33,8 Mo, 17 ms par message sur 1 cœur) 0,945, moyenne élève + KORA-lite 0,961. **L'élève ne bat pas KORA-lite : il n'est pas adopté** (règle du plan), aucun paquet n'est fabriqué et `CERVEAU_FORT_EN_LIGNE` reste vide. Le professeur sur GPU aide pourtant l'élève : 0,945 contre 0,906 sans professeur (`distillation_cv.json`).
- **Bug corrigé pour Colab** : avec transformers 5 et le paquet `kernels` (présents sur Colab), GELU est remplacé par un noyau CUDA, et l'export ONNX de l'élève sur processeur plantait (« gelu_forward … from the 'CPU' backend »). `lite/distillation/commun.py` et le notebook 06 posent `USE_HUB_KERNELS=NO` pour garder les couches d'origine.
- `tests/test_cerveau_fort.py` : si `resultats/distillation_cv_professeur.json` existe, c'est lui qui autorise (ou non) l'adresse du cerveau ; une mesure d'essai est refusée.
- **Côté téléphone** (`web/cerveau-fort.js`, Paramètres → « Cerveau renforcé ») : téléchargement **à la demande, avec accord, en Wi-Fi seulement**, rangé à part (jamais dans l'APK ni dans `web/`). Chaque fichier est vérifié (SHA-256, taille, chemins sûrs), puis un autotest est lancé. En cas d'échec, l'ancien cerveau est gardé. Tout tourne ensuite hors ligne ; si le cerveau renforcé est lent (> 1,5 s) ou en panne, KORA-lite décide seul. Un bouton « Retirer » efface tout.
- Tests : `tests/cerveau_fort.mjs` (28 cas de logique), `tests/cerveau_navigateur.mjs` (vrai moteur ONNX dans Chromium : installation, hors ligne, écart à Python 1e-7, fichier abîmé refusé, retrait), `tests/cerveau_appli.mjs` (parcours complet dans l'appli), et `tests/test_cerveau_fort.py` : aucun fichier de modèle de plus de 5 Mo dans `web/`, et `CERVEAU_FORT_EN_LIGNE` doit rester vide tant que la mesure ne dit pas que l'élève gagne.

### L'assistant sans GPU (lot 2 du plan « KORA sans GPU »)
- **Assistant hors ligne par fiches** (`web/reponses.js`) : 17 fiches écrites et vérifiées à la main, dont 4 nouvelles : « mon compte est bloqué », « comment signaler », « comment reconnaître une arnaque », « puis-je récupérer mon argent ». Chaque fiche a des exemples de questions et des mots-clés.
- **La fiche est choisie comme KORA-lite décide** : n-grammes de caractères (2 à 5, par mot, avec `ngrammes` de `kora-engine.js`), TF-IDF et cosinus avec les exemples, plus un bonus si un mot-clé de la fiche est présent. La fiche d'urgence (« j'ai déjà payé », « j'ai donné mon code ») passe avant tout. Si rien n'est assez proche, KORA rappelle les deux règles d'or au lieu de donner une fiche au hasard.
- **Les questions qui ont une fiche ne passent plus jamais par le serveur**, même avec internet. L'assistant libre Qwen3-4B (GPU, route `/discuter`) ne sert qu'aux questions sans fiche. Il se coupe avec `ASSISTANT_EN_LIGNE = false` dans `web/config.js` (version gratuite : aucun appel). Il n'est jamais nécessaire pour le verdict, qui reste celui de KORA-lite.
- **Mesure** sur 30 questions types (`tests/questions_assistant.json`, formulations différentes des exemples, avec fautes et abréviations) : 30/30 bonnes fiches, 0 appel réseau, 0,5 ms par question. Les anciennes règles en trouvaient 19/30. Les 5 questions hors sujet testées reçoivent les règles d'or.
- La fiche « données » est mise à jour : les questions courantes sont maintenant traitées dans le téléphone.
- Tests : `tests/assistant_hors_ligne.mjs` (les 30 questions, réseau interdit) et, dans `tests/mode_avion.mjs`, une vérification dans l'appli **en ligne** : aucune requête vers le Space pour une question qui a une fiche. Un témoin vérifie qu'une question sans fiche essaie bien l'assistant, ce qui prouve que le compteur détecte les appels.
- Option B du plan (petit modèle de langage dans le téléphone) non retenue pour l'instant : le plan ne le garde que s'il fait mieux que les fiches sur les 30 questions, qui sont déjà à 30/30, et un petit modèle testé en 1.0.13 donnait des conseils dangereux.

## [1.0.14] — 2026-11-27

### KORA pour Windows, avec la bulle
- **Nouveau : l'appli de bureau Windows** (`desktop/`, Electron). C'est la même KORA que sur le téléphone (le dossier `web/`, embarqué dans l'appli : le modèle d'arnaques et la lecture des captures (OCR) tournent sur l'ordinateur), dans une fenêtre, avec l'installateur `KORA-lite-<version>-Windows.exe` attaché à chaque version GitHub.
- **La bulle KORA existe aussi sur PC** : la mascotte flotte par-dessus les autres fenêtres. On clique dessus dans WhatsApp Web, un mail ou un SMS affiché à l'écran : KORA capture l'écran (celui où se trouve la bulle), lit le message et donne son verdict. On la déplace en la glissant, elle se colle au bord de l'écran. Clic droit ou icône de la zone de notification : vérifier l'écran, ouvrir KORA, arrêter la bulle, quitter.
- Comme sur Android, la bulle se cache quand KORA est au premier plan et réapparaît quand on passe sur une autre fenêtre. Fermer la fenêtre de KORA ne ferme pas la bulle : elle reste active.
- Sécurité : la page tourne sans accès à Node.js (isolation de contexte, bac à sable), ne peut ouvrir que `kora://app/` en interne, seul le micro est autorisé, et les liens externes s'ouvrent dans le navigateur.
- Dans l'appli Windows, la dictée du navigateur (sans service derrière dans Electron) est remplacée par l'enregistrement du micro de KORA, comme dans un navigateur qui n'a pas la dictée.
- Changements dans `web/` : `natif.js` (pont Windows à côté du pont Android : `estBureau`, `estAndroid`), `app.js` et `voix.js` (textes et réglages propres au PC).
- `tests/test_version_unique.py` vérifie aussi la version de `desktop/`.
- Pas encore signé : au premier lancement, Windows SmartScreen affiche « Windows a protégé votre PC » → « Informations complémentaires » → « Exécuter quand même ».

## [1.0.13] — 2026-11-26

### La discussion répond toujours
- **Avant**, une question sur deux recevait « Je ne peux pas répondre à ta question : le service en ligne de KORA ne répond pas ». L'assistant en ligne (Qwen3-4B) tourne sur le GPU gratuit de Hugging Face, dont le quota par personne est vite épuisé : mesuré, 5 appels sur 5 refusés (« You have exceeded your ZeroGPU runs limit »).
- **Maintenant**, quand l'assistant ne répond pas, KORA répond avec **une base de réponses écrites et vérifiées à la main** (`web/reponses.js`), dans le téléphone, même sans internet. Elle couvre : déjà victime (les gestes d'urgence), faux dépôt, faux agent, proche piraté sur WhatsApp, liens, prêts, faux gains, codes, solde, et comment utiliser l'appel, la bulle, le fon et les données. Pour une question imprévue, KORA rappelle les deux règles d'or.
- Après un refus pour quota, KORA ne réessaie pas l'assistant en ligne pendant 10 minutes : la réponse est immédiate.
- Un petit modèle de secours sur processeur a été testé puis écarté : il donnait des conseils dangereux (« vous pouvez envoyer la somme à l'opérateur »).

## [1.0.12] — 2026-11-26

### Korachoupi en double
- **Bug corrigé** : l'image d'attente de Korachoupi (ajoutée en 1.0.7) restait affichée sous la mascotte 3D, et on voyait deux Korachoupi superposés. Korachoupi envoie un signal « prêt » à son premier rendu, mais ce signal pouvait partir avant que la page l'écoute. La page vérifie maintenant elle-même si la 3D est affichée, et retire l'image d'attente au plus tard après 15 s.

## [1.0.11] — 2026-11-26

### Discuter n'est plus analyser
- **Avant**, tout message tapé qui n'était ni une salutation ni une question partait en analyse : « merci » ou « je veux acheter un téléphone » recevaient un verdict d'arnaque.
- **Maintenant, dans le chat, KORA discute.** Les petites phrases (« merci », « ça va ? », « qui es-tu ? », « ok ») ont une réponse immédiate, même sans internet ; le reste va à l'assistant.
- **L'analyse se fait** :
  - sur une **capture** (bulle, bouton ou partage d'image) ;
  - sur un **appel suivi** ;
  - quand on la demande : « Vérifier un message » ou « Écrire ou coller ». La barre affiche alors « Colle le message à vérifier… » et le message suivant est analysé ;
  - quand on partage un texte vers KORA depuis une autre appli, et pour les exemples d'arnaques.
- **Un SMS collé dans le chat** (montant, lien, « vous avez reçu »…) n'est plus analysé d'office : KORA demande « Tu veux que je le vérifie ? », avec deux boutons : « Oui, vérifie-le » ou « Non, on discute ».
- Le texte d'aide de la barre devient « Écris à KORA… ».

## [1.0.10] — 2026-11-26

### La voix française marche partout
- **Panne corrigée** : le bouton 🔊 ne disait rien sur certains téléphones. KORA essaie maintenant dans l'ordre :
  1. la voix du téléphone. Le plugin attend que le moteur de voix soit prêt, et essaie les voix françaises de France, générique, du Canada et de Belgique ;
  2. la voix française du navigateur, avec une pause après « couper », car Chrome se tait parfois sinon ;
  3. sinon, une **voix française de secours** du service en ligne (`facebook/mms-tts-fra`, route `/parler_fr`, environ 2 s par phrase).
- Testé sur un navigateur sans aucune voix française : KORA lit la réponse avec la voix de secours, et la bouche de Korachoupi suit le volume.

### Korachoupi réagit de nouveau
- **Bug de la 1.0.7 corrigé** : depuis qu'il se charge vite, Korachoupi pouvait finir de charger avant la page. Celle-ci croyait qu'il n'était jamais prêt et gardait ses messages : la bouche ne bougeait pas et les émotions du verdict n'arrivaient pas. La page vérifie maintenant aussi s'il est déjà chargé, et écoute son signal « prêt ».

### Repris de Dan
- **Accueil par le prénom** : « Bonjour, Augustino 👋 » (« Bonsoir » le soir). Le prénom se choisit dans Profil et reste sur le téléphone.
- **Barre latérale sur grand écran** (à partir de 1 100 px de large) : la marque, le bouton « Nouvelle vérification », la navigation et une carte « Un coup de main ? ». Sur téléphone, la barre du bas ne change pas.

## [1.0.9] — 2026-11-26

### KORA suit un appel
- **La bulle propose deux choix** quand on la touche : « Capture de l'écran » (comme avant) ou **« Suivre un appel »**. Le choix « Suivre un appel » est aussi dans le menu de la mascotte.
- **Pendant l'appel**, on le met en haut-parleur et on garde KORA ouvert. KORA écoute avec le micro du téléphone, sans annulation d'écho, qui effacerait la voix de l'autre personne. Il affiche la durée et le volume, et rappelle de mettre le haut-parleur s'il ne l'est pas.
- **À la fin de l'appel, KORA s'arrête tout seul** : l'appli voit quand l'appel (téléphone ou WhatsApp) se termine. On peut aussi toucher « L'appel est fini ».
- **Transcription** par le service en ligne : route `/transcrire_appel`, sur processeur, environ 0,7 fois la durée de l'appel, 4 minutes au plus.
  - En français : `openai/whisper-small`.
  - En fon : `Professor/mms-300m-fongbe` puis traduction.
  - L'appel est envoyé en WAV 8 kHz μ-law, la qualité d'une ligne téléphonique : environ 1,4 Mo pour 3 minutes.
- **Questions de contexte** :
  - qui a appelé (numéro inconnu, quelqu'un qui se dit agent, un proche) ;
  - ce qui a été demandé (code ou PIN, argent, renvoyer un dépôt, lien ou appli) ;
  - si un SMS est arrivé pendant l'appel, avec sa capture, lue dans le téléphone.
- **Verdict** : KORA-lite analyse la transcription et les réponses, avec les règles propres aux appels (« un opérateur ne t'appelle jamais pour te demander un code »). KORA pose ses questions et dit son verdict à voix haute.
- **Si KORA n'entend rien** (certains téléphones coupent le micro des autres applis pendant un appel), il demande de raconter l'appel, à l'écrit ou au micro, puis pose les mêmes questions.
- **Testé dans un navigateur**, avec un faux micro qui joue un faux appel de « l'agent MTN » (22 s, voix de synthèse) : transcription en 18 s, puis « Arnaque probable · 100 % ». Le cas silencieux est testé aussi.
- **Pas encore essayé sur un vrai téléphone pendant un vrai appel.** KORA-lite a été entraîné sur des SMS : sur des transcriptions d'appels, il s'appuie surtout sur les mots-clés et sur les réponses aux questions.

## [1.0.8] — 2026-11-26

### Barre de message
- Sur l'accueil, la barre de message prend toute la largeur : Korachoupi est déjà dans la carte d'accroche. En pleine discussion, il reste posé à gauche de la barre.

## [1.0.7] — 2026-11-26

### Korachoupi se charge vite
- **three.js embarqué et allégé** : avant, la mascotte téléchargeait three.js depuis internet (jsDelivr) à chaque ouverture, soit 2 Mo non minifiés. Elle utilise maintenant `web/vendor/three/three-korachoupi.min.js` : seules les pièces dont Korachoupi se sert, minifiées (594 Ko, 149 Ko compressés). Le fichier se refait avec `outils/three_korachoupi.sh`.
- **Plus d'attente de la police Google** dans l'appli : la police Rubik ne se charge que sur la page de la mascotte seule.
- **Image d'attente** : tant que la 3D n'est pas prête, une image de Korachoupi (12 Ko) tient sa place, puis s'efface au premier rendu.
- Mesuré sur une 3G lente simulée (1,6 Mbit/s), avec compression comme sur Vercel : la 3D s'affiche en moins de 1,5 s, contre environ 9 s avant. Dans l'appli Android, tout est dans le téléphone : la mascotte marche aussi sans internet.

## [1.0.6] — 2026-11-26

### Accueil allégé
- Retrait des rubriques « Tes dernières vérifications » et « Ou essaie un exemple » de la page d'accueil. L'historique reste dans le menu (Historique), et les exemples d'arnaques dans « Arnaques courantes ».

## [1.0.5] — 2026-11-25

### Mises à jour automatiques
- **L'appli Android se met à jour** : à chaque ouverture, elle regarde la dernière version publiée. S'il y en a une plus récente, un bandeau propose **« Mettre à jour »**. L'appli télécharge l'APK (avec la progression), vérifie son empreinte SHA-256 et ouvre l'installateur d'Android. L'historique et les réglages sont gardés.
- **Paramètres → Mises à jour** : affiche la version installée et permet de chercher une mise à jour à la main.
- Android demande toujours de confirmer l'installation (c'est obligatoire hors Play Store). La première fois, il faut autoriser KORA-lite à installer des applis.
- **La publication est automatique** : un nouveau numéro de version envoyé sur `main` crée tout seul la version GitHub avec l'APK signée. Il n'y a plus besoin de lancer le workflow à la main, et un numéro déjà publié ne provoque plus d'erreur.
- Les notes de version donnent l'empreinte SHA-256 de l'APK.
- **À faire une seule fois** : installer la 1.0.5 à la main sur les téléphones qui ont la 1.0.4. Les versions suivantes seront proposées par l'appli.

## [1.0.4] — 2026-11-25

### KORA parle et écoute
- **KORA lit ses réponses à voix haute** : un bouton haut-parleur sous chaque réponse, et le réglage « KORA parle » pour tout lire automatiquement. Quand on lui parle au micro, il répond toujours à voix haute.
- **En français** : la voix du téléphone (synthèse vocale Android, via le plugin `VoixKora` de l'appli), ou celle du navigateur.
- **En fon** : la voix fon du service en ligne (modèle MMS de Meta, `facebook/mms-tts-fon`, sur processeur : environ 2 s par phrase). Si elle ne répond pas, KORA lit en français.
- **Bouton micro** dans la barre de saisie :
  - en français : la dictée du téléphone ; le texte s'affiche pendant qu'on parle, puis KORA analyse ;
  - en fon : on enregistre un vocal (20 s au plus). L'oreille fon du service (`Professor/mms-300m-fongbe`, sur processeur) le transcrit, il est traduit en français, puis analysé comme un message écrit. Le vocal est converti en WAV 16 kHz dans le téléphone avant l'envoi.
- **Korachoupi parle** : sa bouche s'ouvre et se ferme pendant que KORA parle. En fon, elle suit le volume réel de la voix.
- Service en ligne : nouvelles routes `/parler` et `/ecouter`.
- Testé de bout en bout dans un navigateur, avec un faux micro qui joue un vocal fon : transcription, traduction, verdict, puis réponse dite en fon.
- Pas encore essayé sur un vrai téléphone. Le fon reconnu et prononcé par ces modèles automatiques n'est pas validé par des locuteurs.

## [1.0.3] — 2026-11-25

### Fon écrit sans accents
- **Régression de la 1.0.1 corrigée** : en mode fon, seuls les messages reconnus comme du fon (surtout grâce aux lettres ɛ ɔ ɖ) étaient traduits. Le fon écrit sans ces lettres (« me nyi agent MTN, so code e a na mo do »), très courant sur les claviers de téléphone, était analysé comme du français : KORA répondait « Je n'ai pas bien compris ».
- Désormais, en mode fon, **tout message est traduit, sauf s'il est clairement en français** (au moins deux petits mots français, plus que de mots fon, aucune lettre fon) : un SMS d'arnaque en français collé tel quel reste analysé directement dans le téléphone.

## [1.0.2] — 2026-11-25

### Clavier fon
- En mode fon, une rangée de touches apparaît au-dessus de la barre de saisie : les lettres **ɛ ɔ ɖ Ɛ Ɔ Ɖ** et les trois tons du fon (**haut á, bas à, montant ǎ**). Un ton se pose sur la lettre juste avant le curseur : `ɛ` puis `ǎ` donne `ɛ̌`. Les claviers de téléphone n'ont souvent pas ces lettres.

### Rappel
- Les lettres fon remplacées par `≡` (capture d'un téléphone sous la version 1.0.0) sont corrigées depuis la 1.0.1 par la police embarquée Noto Fon.

## [1.0.1] — 2026-11-25

Corrections après le premier essai de l'application sur un vrai téléphone.

### Lecture des captures d'écran
- **Elle ne marchait pas du tout** : l'application cherchait `createWorker` dans le fichier de Tesseract, qui ne l'exporte que sous `default` (erreur « La lecture de l'image a échoué »). Corrigé.
- Tesseract (programme, moteur et dictionnaire français) est maintenant **embarqué** dans l'application (`web/vendor/tesseract`, 8,5 Mo) : la lecture marche **sans internet**, y compris la première fois dans l'appli Android.
- En cas d'échec, la cause technique s'affiche en petit, pour pouvoir la diagnostiquer.

### Lettres fon
- La police du thème (Plus Jakarta Sans) n'a pas les lettres fon `ɛ ɔ ɖ` ni `ǎ` : avec leurs tons (`ɛ̌`, `ɛ́`, `ɔ́`), elles pouvaient disparaître. Une police de secours, sous-ensemble de **Noto Sans** (licence OFL, `web/polices`, 87 Ko), est embarquée et prend le relais.
- Un message écrit avec `ε` (epsilon grec, fréquent sur les claviers de téléphone) est reconnu comme du fon.

### Quand le service en ligne (Space Hugging Face) refuse ou ne répond pas
- **Plus d'attente sans fin** : 25 s au plus pour une traduction, 60 s pour l'assistant ; la traduction en fon d'un verdict ne le retarde jamais plus de 8 s.
- Messages honnêtes : « le service est saturé (trop de demandes aujourd'hui) » quand le quota GPU gratuit est dépassé, « met trop de temps à répondre » sinon. L'application rappelle que la vérification, elle, marche toujours dans le téléphone.
- En mode fon, **un message écrit en français est analysé directement**, sans passer par le service ; s'il est en fon et que la traduction échoue, KORA reste en français et propose d'écrire le message en français.

## [1.0.0] — 2026-11-25

Première version publiée. Elle rassemble tout le travail fait depuis le prototype « KORA-0.01 » (23 au 25 novembre 2026).

### Nom
- Le projet et son modèle s'appellent **KORA-lite** (au lieu de KORA-0.01), en raison de sa légèreté : moins d'1 Mo, l'analyse se fait dans le téléphone.
- Le gros modèle de la partie GPU s'appelle **KORA AfroXLMR**.

### Application Android (nouveau)
- Application Android construite avec **Capacitor** à partir de l'application web (`android/`), téléchargeable sous forme d'APK signée.
- **Bulle KORA** : la mascotte elle-même (détourée, sans cercle autour) flotte par-dessus les autres applis, comme les bulles de Messenger. On la déplace du doigt, elle se colle au bord, on la glisse sur la croix pour la fermer. Quand on la touche, elle capture l'écran et ouvre KORA, qui lit le message (OCR dans le téléphone) et dit s'il s'agit d'une arnaque.
- **Partager → KORA-lite** depuis n'importe quelle appli (capture d'écran ou texte).
- Icône, écran de démarrage et bulle faits à partir de la mascotte (`outils/rendu_mascotte.mjs`, `outils/ressources_android.py`).
- **Une seule clé de signature** pour toutes les versions : le workflow de publication refuse une APK signée avec une autre clé (`android/empreinte-cle.txt`).

### Analyse
- KORA-lite : n-grammes de caractères et régression logistique, 5 catégories d'arnaques (964 Ko).
- **Vrais messages** : 267 messages réels de stop-arnaque-237 (Cameroun, CC-BY-4.0) ajoutés à l'entraînement avec un poids de 5, à côté des 5 342 messages synthétiques (`data/externes/preparer.py`).
- **Évaluation sur de vrais messages**, jamais vus à l'entraînement : AUC 0,964 (contre 0,728 pour le modèle entraîné sur le synthétique seul) ; 89,7 % des arnaques signalées pour 6,1 % de fausses alertes (seuil 50 %), 71,3 % pour 1,1 % (seuil 70 %) ; 3 fois plus d'arnaques repérées que les règles seules.
- Comparaison des sources (`lite/comparer_sources.py`) : les conversations téléphoniques en anglais (menaattia, teeconnie) font baisser la détection sur les vrais messages, elles ne sont pas utilisées ; les transactions d'electricsheepafrica n'ont pas de texte.
- Sondage de 800 personnes (Ngaoundéré) : 39 % déjà victimes, surtout de faux agents et de faux messages de dépôt (`resultats/sondage_mobile_money.json`).
- Raisons affichées par des règles vérifiables (`kora_lib.SIGNAUX`), jamais inventées.
- Contexte de l'expéditeur : nom officiel ou numéro ordinaire, SMS, WhatsApp ou appel, possibilité de répondre, premier contact.
- Données : ajout de vraies promos d'opérateur dans les messages légitimes, pour éviter les fausses alertes.

### Application web
- Interface de discussion : carte de verdict, étapes visibles, état de KORA, cartes d'idées, historique sur le téléphone.
- Menu, catalogue des arnaques courantes, paramètres (langue, texte plus grand, moins d'animations, historique), conseil du jour.
- **Korachoupi**, la mascotte 3D qui réagit au verdict, rangée dans `web/mascotte/korachoupi.html` avec son code lisible ; menu de la mascotte façon bulle de discussion.
- Lecture des captures d'écran (Tesseract.js), « Partager → KORA » quand l'appli web est installée, fonctionnement hors ligne.
- Fon écrit : KORA comprend un message en fon et répond en fon (service `space/`). Le vocal fon a été retiré de l'application ; il reste dans les notebooks GPU.
- Discussion libre : un assistant open source (Qwen3) explique le verdict, sans jamais le remplacer.

### Partie GPU (notebooks)
- 5 notebooks Colab : données, cerveau AfroXLMR, reconnaissance vocale fon, démo, entraînement de la reconnaissance vocale fon sur J'aime Ma Langue.
- Entraînement d'AfroXLMR qui tient sur le GPU T4 gratuit (AdamW 8 bits).
- Space Hugging Face compatible ZeroGPU.

### Qualité
- `tests/` : l'application (JavaScript) donne exactement les mêmes nettoyages, probabilités, verdicts et signaux que Python (scikit-learn), y compris sur les vrais messages, et la version est la même partout.
- README à jour avec les vrais chiffres ; résultats sans chemin propre à une machine.
