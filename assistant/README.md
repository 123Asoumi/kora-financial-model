# KORA apprend à discuter : professeur → élève (distillation)

1. **Le professeur** (NVIDIA Nemotron-3.5-Super, 120B) écrit des milliers de conversations où KORA discute
   normalement, en respectant ses règles (`consignes.py`). Les conversations fautives sont jetées
   (numéro ou lien inventé, code demandé, réponse trop longue, verdict contredit) : `generer_dialogues.py`.
2. **L'élève** (par défaut NVIDIA Nemotron-3.5-Bolt-E4B, 4B actifs) apprend à parler ainsi, par LoRA, sur les
   seules réponses de KORA : `entrainer_eleve.py`.
3. L'élève remplace l'assistant actuel du Space (route `/discuter`, aujourd'hui Qwen3-4B).

Le professeur ne tient que sur un gros GPU (2 × H200, HF Jobs) ou derrière l'API NVIDIA ; l'élève s'entraîne
sur un GPU de 24 Go ou plus (L4, L40S, A100), ou un T4 avec `--4bits`.

```bash
export PROF_URL=https://integrate.api.nvidia.com/v1 PROF_CLE=nvapi-...    # ou un serveur vLLM à toi
python assistant/generer_dialogues.py --nombre 3000
python assistant/entrainer_eleve.py --donnees data/assistant/dialogues.jsonl --sortie modeles/kora-eleve
```

Pourquoi pas « prendre le code de Nemotron » ? Le code d'un modèle n'est que le plan du cerveau ; ce qu'il
sait est dans ses poids (120 milliards de nombres, ~75 Go). Pour faire passer ce savoir dans un petit modèle,
il faut que le grand parle et que le petit apprenne : c'est la distillation.
