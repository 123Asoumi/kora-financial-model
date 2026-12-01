# Site de présentation de KORA

Une page statique, sans outil de construction : `index.html` (styles et scripts inclus), l'image de la mascotte (`korachoupi.webp`) et l'icône (`icone.png`).

- **Voir le site** : ouvrir `site/index.html` dans un navigateur.
- **Le publier** : déployer le dossier `site/` tel quel (par exemple un projet Vercel dont le dossier racine est `site`).
- **Liens à adapter** : le bouton « Navigateur » pointe vers `https://kora-0-01.vercel.app` ; les boutons Android et Windows vers la dernière version GitHub (`/releases/latest`). Remplacer ces adresses dans `index.html` si le site a son propre domaine.
- **Contenu** : tout vient du projet (README, journal des versions, exemples de l'appli). Aucun avis ni chiffre d'usage n'est inventé : les chiffres de la carte sombre (modèle de 964 Ko, 5 types de messages, 2 langues, 3 écrans) sont ceux du dépôt.
- **Mascotte** : la vraie mascotte 3D de l'appli, non modifiée (`site/mascotte/korachoupi.html` et `site/vendor/three/`, copies exactes de `web/mascotte/` et `web/vendor/three/`). Elle ne se charge que lorsqu'elle est à l'écran (une ou deux à la fois), puis est pilotée par message : elle cligne, s'interroge, joue une note et change d'humeur selon l'endroit de la page (fâchée sur une arnaque, joyeuse sur un vrai SMS). Avec « réduire les animations » ou « économie de données », l'image fixe reste affichée (`korachoupi.webp`). Si l'appli change la mascotte, recopier ces deux fichiers.
- **Marque et couleurs** : le site porte le nom **GPUteam5** (logo `gputeam5.png`, version blanche `gputeam5-blanc.png` pour les fonds noirs). Palette : blanc, bleu du logo `#0052FE`, noir `#0B0F1A` ; la couleur vient du logo, de la mascotte (orange) et des vrais écrans de l'appli. Polices : Space Grotesk (titres) et Inter (texte). Une seule échelle d'espacement, un seul rayon pour les cartes, un seul bouton (la pilule).
- **Vrais écrans** : `site/img/app-*.webp` sont de vraies captures de l'appli KORA (web), avec trois messages passés dans le modèle. À refaire si l'interface de l'appli change.
- **Équipe** : les photos et les rôles viennent du pitch (`pitch/equipe/`), déjà publics.
- **Mascotte vivante** : elle se tourne vers le curseur (ordinateur), réagit au survol des boutons de la page d'accueil et des tuiles de chiffres, et enchaîne de petites scènes (humeurs, note jouée, tour sur elle-même, « ? ») selon l'endroit de la page. Les scènes sont dans `SCENARIOS` (`site/index.html`).
