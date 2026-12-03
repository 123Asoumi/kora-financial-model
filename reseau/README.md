# KORA-réseau : les trois modèles Kumo de NVIDIA sur des transactions Mobile Money

> ⚠️ **Données synthétiques** (`simuler_momo.py`) : aucune donnée réelle de transactions n'est disponible.
> Les chiffres valident la mécanique ; ils ne prédisent pas la performance chez un vrai opérateur.

| Axe | Modèle | Ce qu'il regarde |
|---|---|---|
| 1. L'instant | [Kumo Tabular](https://huggingface.co/nvidia/Kumo-Tabular) | une ligne de nombres sur la transaction (montant, heure, destinataire…) |
| 2. Le temps | [Kumo-Anomaly](https://huggingface.co/nvidia/Kumo-Anomaly) (Kumo-TS) | l'activité heure par heure de l'envoyeur sur 48 h |
| 3. Le réseau | [Kumo Relational](https://huggingface.co/nvidia/Kumo-Relational) | le graphe comptes ↔ transactions, à partir des comptes déjà signalés |

```bash
pip install structured-data-models scikit-learn pandas
python reseau/simuler_momo.py                                # les données simulées
HF_HUB_DISABLE_XET=1 python reseau/evaluer_trois_axes.py     # ~1 h 45 sur processeur, surtout l'axe 2
```

## Résultats (`resultats/kora_reseau_trois_axes.json`)

Apprentissage sur les jours 0-39, test sur les jours 40-59 : 2 146 transactions, dont 346 arnaques.
« Détection » = part des arnaques attrapées quand on règle le seuil sur 1 % de fausses alertes.

| Variante | AUC | Détection | Détection, réseaux nés après la coupure |
|---|---|---|---|
| **Axe 1 seul (Kumo Tabular)** | **0,988** | **82 %** | **79 %** |
| Axe 2 seul (Kumo-Anomaly) | 0,591 | 2 % | 2 % |
| Axe 2, référence simple (écart à la moyenne) | 0,658 | 6 % | 8 % |
| Axe 3 seul (Kumo Relational) | 0,838 | 0 % | 0 % |
| Fusion des trois axes (Kumo) | 0,988 | 81 % | 65 % |
| Référence : gradient boosting, axe 1 | 0,985 | 74 % | 71 % |
| Référence : gradient boosting, trois axes | 0,978 | 71 % | 60 % |

Comptes (axe 3) : Kumo Relational repère les comptes frauduleux avec une AUC de **0,81** (score moyen 0,43
contre 0,01 pour un compte normal), sans avoir vu leur étiquette.

## Ce qu'on en retient

- **Kumo Tabular fait le travail** : il bat le gradient boosting à données égales (écart d'AUC +0,010,
  IC95 [+0,006 ; +0,016]) et attrape 82 % des arnaques à 1 % de fausses alertes, en ~5 ms par transaction.
- **Kumo-Anomaly n'apporte rien ici** : plus faible qu'un simple calcul d'écart, et 1,6 s par transaction
  sur processeur (il est fait pour GPU). Les arnaques simulées ne se trahissent pas assez par une rupture
  du rythme de l'envoyeur ; à retester sur de vraies séries.
- **Kumo Relational trouve les mules, mais ne rend pas la note d'une transaction meilleure** : la fusion
  égale l'axe 1 seul (écart −0,000, IC95 [−0,003 ; +0,002]) et fait moins bien sur les réseaux nouveaux
  (65 % contre 79 %), qu'il ne connaît pas encore. Il est plus utile comme **liste de comptes à surveiller
  pour l'opérateur** que comme entrée du score en temps réel.

`kora_reseau.py` : le module de notation pour la production (côté serveur).
