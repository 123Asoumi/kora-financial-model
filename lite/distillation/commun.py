"""Données et outils partagés par le professeur et l'élève (lot 4).

Deux modes :
  - « mesure » : on entraîne SANS aucun vrai message, puis on juge sur les 267 vrais messages.
    C'est la comparaison honnête avec KORA-lite entraîné de la même façon (voir eleve.py).
  - « final »  : on entraîne avec tout (vrais messages comptés POIDS_VRAIS_MESSAGES fois),
    pour le modèle livré, seulement si la mesure a montré que l'élève bat KORA-lite.
"""
import os
import random
import sys
import unicodedata

import contextlib

import numpy as np
import pandas as pd
import torch

# transformers ≥ 5 remplace GELU par un noyau CUDA du paquet « kernels » (présent sur Colab) ; le modèle
# ramené sur processeur pour l'export ONNX plante alors (« gelu_forward … from the 'CPU' backend »).
# On garde les couches d'origine : lu à chaque from_pretrained, donc il suffit de le poser avant.
os.environ.setdefault("USE_HUB_KERNELS", "NO")

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, RACINE)
from kora_lib import CATEGORIES  # noqa: E402

ID = {c: i for i, c in enumerate(CATEGORIES)}
SYNTH = os.path.join(RACINE, "data", "kora_fr.csv")
NUMERIQUE = os.path.join(RACINE, "data", "kora_numerique.csv")  # lite/generer_arnaques_numeriques.py
VRAIS = os.path.join(RACINE, "data", "externes", "stop_arnaque_237.csv")
POIDS_VRAIS_MESSAGES = 5
LONGUEUR_MAX = 128
# KORA_DOSSIER_DISTILLATION : ailleurs que dans le dépôt (Colab : Google Drive, pour survivre à une déconnexion)
DOSSIER = os.environ.get("KORA_DOSSIER_DISTILLATION") or os.path.join(RACINE, "modeles", "distillation")
APPAREIL = torch.device("cuda" if torch.cuda.is_available() else "cpu")
GPU = APPAREIL.type == "cuda"


def precision_mixte():
    """Calcul en float16 sur GPU (T4 de Colab : ~4× plus rapide), float32 sur processeur."""
    return torch.autocast("cuda", dtype=torch.float16) if GPU else contextlib.nullcontext()


def vers(x):
    """Envoie un lot de jetons (BatchEncoding) ou un tenseur sur l'appareil de calcul."""
    return x.to(APPAREIL)


def lire(mode):
    """Renvoie (entraînement, vrais messages) ; en mode « mesure », aucun vrai message à l'entraînement."""
    # synthétiques : paiement mobile (kora_fr.csv) + arnaques numériques (kora_numerique.csv, s'il existe)
    s = pd.concat([pd.read_csv(f) for f in (SYNTH, NUMERIQUE) if os.path.exists(f)], ignore_index=True).dropna(subset=["texte"])
    s["poids"] = 1.0
    v = pd.read_csv(VRAIS).dropna(subset=["texte"]) if os.path.exists(VRAIS) else s.iloc[:0]
    v["poids"] = float(POIDS_VRAIS_MESSAGES)
    entr = s if mode == "mesure" else pd.concat([s, v], ignore_index=True)
    for d in (entr, v):
        d["y"] = d["categorie"].map(ID)
    return entr.reset_index(drop=True), v.reset_index(drop=True)


def sans_accents(t):
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


def variantes(textes, n=2, graine=0):
    """Textes de transfert pour la distillation : les messages tels quels et des variantes
    (casse, accents, coupures, mots mélangés) que le professeur étiquette lui-même."""
    r = random.Random(graine)
    sortie = list(textes)
    for t in textes:
        for _ in range(n):
            mots = t.split()
            choix = r.random()
            if choix < 0.2:
                u = t.upper()
            elif choix < 0.4:
                u = sans_accents(t.lower())
            elif choix < 0.6 and len(mots) > 6:
                a = r.randint(0, len(mots) // 3)
                u = " ".join(mots[a:a + r.randint(len(mots) // 2, len(mots))])
            elif choix < 0.8 and len(mots) > 4:
                i = r.randrange(len(mots) - 1)
                mots[i], mots[i + 1] = mots[i + 1], mots[i]
                u = " ".join(mots)
            else:
                autre = r.choice(textes).split()
                u = " ".join(mots[: max(1, len(mots) // 2)] + autre[len(autre) // 2:])
            sortie.append(u)
    return sortie


def risque(probas):
    return 1 - np.asarray(probas)[:, ID["legitime"]]
