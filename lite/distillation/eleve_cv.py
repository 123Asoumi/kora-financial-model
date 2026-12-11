"""Lot 4, mesure complémentaire : l'élève AVEC les vrais messages, en validation croisée groupée (5 plis).

C'est exactement le protocole qui donne à KORA-lite son AUC de 0,965 sur les vrais messages
(lite/entrainer_kora_lite.py : mêmes plis GroupKFold par modele_id, mêmes poids). L'élève y apprend
directement les catégories, sans professeur : distiller dans chaque pli demanderait 5 professeurs
(5 × ~1 h sur processeur). La mesure « mesure » d'eleve.py, elle, compare avec professeur, sans vrais messages.

    python lite/distillation/eleve_cv.py      → resultats/distillation_cv.json
"""
import json
import os
import sys

import numpy as np
import torch
from sklearn.model_selection import GroupKFold

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import CATEGORIES, DOSSIER, RACINE, lire  # noqa: E402
from eleve import EPOQUES, GRAINE, former, juger, kora_lite, predire_torch, preparer_eleve  # noqa: E402

PLIS = 5


def main():
    torch.manual_seed(GRAINE)
    np.random.seed(GRAINE)
    tout, _ = lire("final")
    tout["vrai"] = tout["source"].fillna("synthetique") != "synthetique"
    groupes = tout["modele_id"].fillna(tout.index.to_series().astype(str))
    P_eleve = np.zeros((len(tout), len(CATEGORIES)), dtype=np.float32)
    P_lite = np.zeros_like(P_eleve)
    minutes = []
    for k, (tr, te) in enumerate(GroupKFold(n_splits=PLIS).split(tout, tout["y"], groups=groupes)):
        a, b = tout.iloc[tr].reset_index(drop=True), tout.iloc[te].reset_index(drop=True)
        textes = a["texte"].astype(str).tolist()
        modele, tok, _ = preparer_eleve(textes, os.path.join(DOSSIER, "cv", f"pli{k}"))
        minutes.append(former(modele, tok, textes, a["y"].values, a["poids"].values.astype(np.float32), None))
        P_eleve[te] = predire_torch(modele, tok, b["texte"].astype(str).tolist())
        P_lite[te] = kora_lite(a, b)
        print(f"pli {k + 1}/{PLIS} fait", flush=True)
    v = tout[tout["vrai"]].reset_index(drop=True)
    m = tout["vrai"].values
    res = {"protocole": f"validation croisée groupée {PLIS} plis (comme lite/entrainer_kora_lite.py), vrais messages poids 5, élève sans professeur",
           "epoques": EPOQUES, "minutes_par_pli": minutes,
           "vrais_messages": {"kora_lite": juger(v, P_lite[m]), "eleve_fp32": juger(v, P_eleve[m]),
                              "moyenne_eleve_et_kora_lite": juger(v, (P_lite[m] + P_eleve[m]) / 2)}}
    json.dump(res, open(os.path.join(RACINE, "resultats", "distillation_cv.json"), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
