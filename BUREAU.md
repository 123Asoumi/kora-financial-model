# KORA Dev : l'agent de développement de KORA pour PC

Sur PC, KORA n'est plus le détecteur d'arnaques (qui reste sur le téléphone et le web) : c'est **KORA Dev**, un agent de développement. On choisit un dossier de projet, on lui écrit ce qu'on veut (« explique-moi ce projet », « corrige les tests qui échouent », « ajoute un bouton… ») ; il lit le code, cherche, modifie les fichiers et lance des commandes jusqu'à ce que ce soit fait, puis explique ce qu'il a fait.

Tout le code est en **Rust** (dossier `desktop/`), la fenêtre avec **egui**. Un seul fichier `KORA-dev-<version>-Windows.exe`, sans installation, attaché à chaque version GitHub.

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
| `desktop/src/main.rs` | La fenêtre : dossier de travail, conversation, demandes d'accord, réglages. Rendu wgpu (DirectX 12 / Vulkan), et OpenGL si la carte graphique ne le permet pas (`KORA_RENDU=gl` le force) |
| `desktop/src/agent.rs` | La boucle de l'agent (dans un fil à part) : modèle → outils → résultats → modèle… |
| `desktop/src/outils.rs` | Les six outils, le contrôle des chemins, l'arrêt des commandes |
| `desktop/src/modele.rs` | Le client compatible OpenAI, et un faux modèle pour les tests |
| `desktop/src/reglages.rs` | Les réglages |
| `desktop/tests/` | Tests : outils, boucle complète avec un faux modèle (accord, refus, « toujours », erreurs), vraie requête HTTP vers un faux serveur |

```bash
cd desktop && cargo test && cargo run --release
```

La CI (`.github/workflows/bureau.yml`) teste et construit l'exécutable sous Windows à chaque changement de `desktop/`. `publier.yml` l'attache à chaque nouvelle version. L'exécutable n'est pas signé : au premier lancement, Windows SmartScreen affiche « Windows a protégé votre PC » → « Informations complémentaires » → « Exécuter quand même ».

## Pas encore là

- Pas de mise à jour automatique (celle préparée pour l'ancienne appli Electron est gardée dans l'historique git, commit `1ef040f`).
- Les réponses du modèle arrivent d'un coup, pas mot à mot.
- Une seule conversation à la fois ; elle n'est pas gardée quand on ferme KORA Dev.
