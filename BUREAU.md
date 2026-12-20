# KORA Dev : l'éditeur de code de KORA pour PC, avec son agent

Sur PC, KORA n'est plus le détecteur d'arnaques (qui reste sur le téléphone et le web) : c'est **KORA Dev**, un éditeur de code avec un agent de développement intégré. On ouvre un dossier de projet, on code soi-même ou on écrit à l'agent ce qu'on veut (« explique-moi ce projet », « corrige les tests qui échouent », « ajoute un bouton… ») ; il lit le code, cherche, modifie les fichiers et lance des commandes jusqu'à ce que ce soit fait, puis explique ce qu'il a fait.

Tout le code est en **Rust** (dossier `desktop/`), la fenêtre avec **egui**. Un seul fichier `KORA-dev-<version>-Windows.exe`, sans installation, attaché à chaque version GitHub.

## L'écran

KORA Dev est d'abord **une conversation**, aux couleurs de KORA (thème clair lavande, violet #5B2FD6, police Plus Jakarta Sans, mascotte Korachoupi).

| Zone | Ce qu'on y fait |
|---|---|
| **Barre de gauche** | **Nouvelle conversation** (Ctrl+N), recherche dans les conversations, **Projets** avec leurs conversations (la plus récente d'abord, « Voir tout » au-delà de 5 ; clic droit : supprimer, retirer un projet), l'état du modèle (point vert : le serveur répond) et les **Réglages** |
| **Accueil** | « Que construit-on aujourd'hui ? », la zone de saisie et des idées de demandes |
| **Conversation** | Ta demande, les réponses de KORA, ses actions regroupées en une carte (« 3 actions » : Lu, Modifié, Lancé… ; un clic montre le résultat, **Ouvrir** ouvre le fichier), et **la demande d'accord dans le fil**, avec le changement en rouge / vert et **Autoriser**, **Toujours pour cette session**, **Refuser** |
| **Zone de saisie** | Entrée envoie, Maj+Entrée va à la ligne ; **＋** joint un fichier du projet (`@chemin`) ; puces du projet, du modèle et du mode d'accord ; bouton **Arrêter** pendant le travail |
| **Fichiers** (bouton en haut, panneau de droite) | L'arbre du projet et l'éditeur à onglets : coloration syntaxique, numéros de ligne, **Ctrl+S**, ● = modifié non enregistré |
| **Terminal** (bouton en haut) | Une commande dans le dossier du projet, sortie à la fin, **Arrêter** |

**Les conversations sont gardées** dans `%APPDATA%\KORA-dev\conversations\` (un fichier JSON chacune) et se rouvrent d'un clic, même après avoir fermé KORA Dev.

**L'éditeur suit ce que fait l'agent** : un fichier que l'agent écrit ou modifie s'ouvre dans un onglet ; un onglet ouvert se recharge tout seul quand le fichier change sur le disque. Si tu modifiais ce fichier en même temps, rien n'est écrasé : un bandeau propose **Reprendre la version du disque** ou **Garder ma version**. L'agent lit les fichiers sur le disque : un bandeau rappelle les fichiers non enregistrés, avec **Tout enregistrer**.

**Elle bouge comme KORA** (`desktop/src/mouvement.rs`, repris de l'appli web) : la courbe signature `cubic-bezier(.2, .8, .2, 1)` et les mêmes durées (0,15 s survol, 0,2 s bascules, 0,3 s panneaux, 0,35 s messages, 0,45 s carte importante). Chaque message **monte** dans le fil en apparaissant, la demande d'accord arrive d'un seul mouvement comme le verdict sur le web, les panneaux Fichiers et Terminal **glissent** depuis leur bord, « KORA réfléchit » a les **trois points** de l'appli, le point d'attente **bat** (pouls), une action en cours fait **tourner sa roue**. Sur l'accueil, **Korachoupi respire, se balance**, et toutes les quelques secondes regarde de côté, penche la tête ou fait un petit saut. **Réglages → Moins d'animations** arrête tout (mascotte immobile, interface sans mouvement), comme sur le web.

Polices embarquées (licence SIL OFL, dans `desktop/assets/polices/`) : Plus Jakarta Sans et JetBrains Mono.

## Le modèle

KORA Dev parle le protocole « chat completions » compatible OpenAI, avec les outils (*tools*). Par défaut : le modèle **`kora`** sur `http://localhost:11434/v1` (le serveur local d'Ollama). Dans **Réglages** : l'adresse, le nom du modèle, une clé d'API si le serveur en demande une, et **Tester la connexion**. Marche avec Ollama, llama.cpp (`llama-server`), LM Studio, vLLM… et le futur service de modèles de KORA.

Le modèle doit savoir utiliser des outils (*function calling*). KORA-lite, le petit modèle anti-arnaques du téléphone, ne sait pas écrire de code : il faut un modèle de langage pour le code, servi sous le nom « kora ».

Les réglages sont dans `%APPDATA%\KORA-dev\reglages.json` (la clé d'API y est en clair).

## Les outils de l'agent

| Outil | Ce qu'il fait | Accord demandé |
|---|---|---|
| `lire_fichier` | lit un fichier texte (avec numéros de ligne) | non |
| `lister` | liste un dossier (sans `.git`, `target`, `node_modules`…) | non |
| `chercher` | cherche une expression régulière dans le projet | non |
| `ecrire_fichier` | crée ou remplace un fichier | **oui**, avec le contenu |
| `modifier_fichier` | remplace un passage exact (unique) d'un fichier | **oui**, avec le changement en rouge / vert |
| `commande` | lance une commande (`cmd /C` sous Windows), 2 min maximum | **oui**, avec la commande |

À chaque demande d'accord : **Autoriser**, **Toujours autoriser cet outil (cette session)** ou **Refuser** (l'agent en est informé et propose autre chose). **Arrêter** coupe la demande en cours et la commande lancée, avec tout ce qu'elle a démarré.

Sécurité : tout chemin est relatif au dossier de travail ; un chemin qui en sort (`..`, chemin absolu) est refusé. Au plus 40 allers-retours avec le modèle par demande ; sorties coupées à 100 000 caractères.

## Le code

| Fichier | Rôle |
|---|---|
| `desktop/src/main.rs` | La fenêtre : barre des projets et conversations, fil de la conversation, demandes d'accord, fichiers, éditeur, terminal, réglages. Rendu wgpu (DirectX 12 / Vulkan), et OpenGL si la carte graphique ne le permet pas (`KORA_RENDU=gl` le force) |
| `desktop/src/agent.rs` | La boucle de l'agent (dans un fil à part) : modèle → outils → résultats → modèle… |
| `desktop/src/outils.rs` | Les six outils, le contrôle des chemins, l'arrêt des commandes |
| `desktop/src/modele.rs` | Le client compatible OpenAI, et un faux modèle pour les tests |
| `desktop/src/projet.rs` | L'arbre des fichiers, les onglets (ouvrir, enregistrer, suivre le disque, conflits), le langage d'un fichier |
| `desktop/src/conversations.rs` | Les conversations gardées sur le disque, et le fil affiché reconstruit depuis l'historique |
| `desktop/src/mouvement.rs` | Le système d'animation de KORA : courbes, durées, entrées (monte, glisse, fondu), boucles (points, pouls, roue), gestes de la mascotte |
| `desktop/src/reglages.rs` | Les réglages (la liste des projets, « Moins d'animations ») |
| `desktop/tests/` | Tests : outils, onglets et arbre, conversations gardées, animations, boucle complète avec un faux modèle (accord, refus, « toujours », erreurs), vraie requête HTTP vers un faux serveur |

```bash
cd desktop && cargo test && cargo run --release
```

La CI (`.github/workflows/bureau.yml`) teste et construit l'exécutable sous Windows à chaque changement de `desktop/`. `publier.yml` l'attache à chaque nouvelle version. L'exécutable n'est pas signé : au premier lancement, Windows SmartScreen affiche « Windows a protégé votre PC » → « Informations complémentaires » → « Exécuter quand même ».

## Pas encore là

- Pas de mise à jour automatique (celle préparée pour l'ancienne appli Electron est gardée dans l'historique git, commit `1ef040f`).
- Les réponses du modèle arrivent d'un coup, pas mot à mot.
- Une seule conversation tourne à la fois.
- L'éditeur n'a pas encore : recherche / remplacement dans le fichier, recherche dans tout le projet, complétion de code. Le terminal affiche la sortie d'une commande quand elle est finie (pas de programme interactif).
