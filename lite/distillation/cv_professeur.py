"""Lot 4, la mesure qui décide (GPU) : professeur ET élève refaits dans chaque pli.

Même protocole que KORA-lite (lite/entrainer_kora_lite.py) : validation croisée groupée 5 plis par
modele_id, vrais messages comptés 5 fois. Dans chaque pli, et seulement avec les messages du pli
d'entraînement :
  1. le professeur AfroXLMR-large est affiné ;
  2. il étiquette les textes de transfert (messages du pli + variantes) ;
  3. l'élève est distillé, exporté en ONNX int8 ;
  4. professeur, élève int8 et KORA-lite jugent les messages du pli de test, jamais vus.
Aucun message de test ne sert à entraîner quoi que ce soit : c'est la comparaison honnête avec
l'AUC 0,965 de KORA-lite. Sur un T4 de Colab : ~10 min par pli. Sur processeur : ~2 h par pli.

    python lite/distillation/cv_professeur.py      → resultats/distillation_cv_professeur.json

Chaque pli fini est gardé (DOSSIER/cv_professeur/pliK.npz) : après une déconnexion, relancer
la même commande reprend au pli suivant.
Variables : KORA_PLIS (5), KORA_ESSAI=1 (300 messages synthétiques + vrais messages, pour vérifier
la chaîne), KORA_PROFESSEUR, KORA_EPOQUES_PROF, KORA_EPOQUES (élève).
"""
import gc
import json
import os
import sys
import time

import numpy as np
import pandas as pd
import torch
from sklearn.model_selection import GroupKFold

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import CATEGORIES, DOSSIER, GPU, RACINE, lire, variantes  # noqa: E402
import professeur  # noqa: E402
from eleve import EPOQUES, exporter, former, juger, kora_lite, predire_onnx, predire_torch, preparer_eleve  # noqa: E402

PLIS = int(os.environ.get("KORA_PLIS", 5))
ESSAI = os.environ.get("KORA_ESSAI") == "1"


def liberer():
    gc.collect()
    if GPU:
        torch.cuda.empty_cache()


def un_pli(k, a, b, dossier):
    debut = time.time()
    prof, tok_p = professeur.entrainer(a)
    P_prof = professeur.predire(prof, tok_p, b["texte"].astype(str).tolist())
    transfert = variantes(a["texte"].astype(str).tolist())
    Q = professeur.predire(prof, tok_p, transfert)
    minutes_prof = round((time.time() - debut) / 60, 1)
    del prof, tok_p
    liberer()

    dur = np.full(len(transfert), -1)
    dur[: len(a)] = a["y"].values  # les premiers textes de transfert sont les messages d'origine
    poids = np.ones(len(transfert), dtype=np.float32)
    poids[: len(a)] = a["poids"].values
    sortie = os.path.join(dossier, f"eleve{k}")
    eleve, tok, _ = preparer_eleve(transfert, sortie)
    minutes_eleve = former(eleve, tok, transfert, dur, poids, Q)
    P_fp32 = predire_torch(eleve, tok, b["texte"].astype(str).tolist())
    brut, q = exporter(eleve, tok, sortie)
    P_int8, temps = predire_onnx(q, tok, b["texte"].astype(str).tolist())
    taille = os.path.getsize(q) / 1e6
    del eleve
    liberer()
    return dict(prof=P_prof, fp32=P_fp32, int8=P_int8, lite=kora_lite(a, b), temps=np.array(temps),
                minutes=np.array([minutes_prof, minutes_eleve]), taille=np.array(taille))


def main():
    np.random.seed(0)
    tout, _ = lire("final")
    if ESSAI:
        synth = tout["source"].fillna("synthetique") == "synthetique"
        tout = pd.concat([tout[synth].sample(300, random_state=0), tout[~synth]]).reset_index(drop=True)
    tout["vrai"] = tout["source"].fillna("synthetique") != "synthetique"
    groupes = tout["modele_id"].fillna(tout.index.to_series().astype(str))
    dossier = os.path.join(DOSSIER, "cv_professeur" + ("_essai" if ESSAI else ""))
    os.makedirs(dossier, exist_ok=True)
    P = {c: np.zeros((len(tout), len(CATEGORIES)), dtype=np.float32) for c in ("prof", "fp32", "int8", "lite")}
    temps, minutes, tailles = [], [], []
    for k, (tr, te) in enumerate(GroupKFold(n_splits=PLIS).split(tout, tout["y"], groups=groupes)):
        fichier = os.path.join(dossier, f"pli{k}.npz")
        if os.path.exists(fichier):
            r = dict(np.load(fichier))
            print(f"pli {k + 1}/{PLIS} : déjà fait, repris", flush=True)
        else:
            r = un_pli(k, tout.iloc[tr].reset_index(drop=True), tout.iloc[te].reset_index(drop=True), dossier)
            np.savez(fichier, **r)
            print(f"pli {k + 1}/{PLIS} fait : professeur {r['minutes'][0]} min, élève {r['minutes'][1]} min", flush=True)
        for c in P:
            P[c][te] = r[c]
        temps += list(r["temps"]); minutes.append(r["minutes"].tolist()); tailles.append(float(r["taille"]))
    m = tout["vrai"].values
    v = tout[m].reset_index(drop=True)
    res = {
        "protocole": f"validation croisée groupée {PLIS} plis (comme lite/entrainer_kora_lite.py), vrais messages poids 5 ; "
                     "professeur et élève refaits dans chaque pli, jugés sur le pli de test jamais vu",
        "essai": ESSAI,
        "appareil": torch.cuda.get_device_name(0) if GPU else "processeur",
        "professeur": professeur.BASE, "epoques_professeur": professeur.EPOQUES, "epoques_eleve": EPOQUES,
        "minutes_par_pli_professeur_eleve": minutes,
        "taille_onnx_int8_mo": round(max(tailles), 1),
        "temps_par_message_ms_1_coeur": {"median": round(float(np.median(temps)), 1), "p95": round(float(np.percentile(temps, 95)), 1)},
        "vrais_messages": {
            "kora_lite": juger(v, P["lite"][m]),
            "professeur_afroxlmr_large": juger(v, P["prof"][m]),
            "eleve_fp32": juger(v, P["fp32"][m]),
            "eleve_int8": juger(v, P["int8"][m]),
            "moyenne_eleve_int8_et_kora_lite": juger(v, (P["int8"][m] + P["lite"][m]) / 2),
        },
    }
    vm = res["vrais_messages"]
    res["eleve_bat_kora_lite"] = vm["eleve_int8"]["auc"] > vm["kora_lite"]["auc"]
    res["moyenne_bat_kora_lite"] = vm["moyenne_eleve_int8_et_kora_lite"]["auc"] > vm["kora_lite"]["auc"]
    nom = "distillation_cv_professeur" + ("_essai" if ESSAI else "") + ".json"
    json.dump(res, open(os.path.join(RACINE, "resultats", nom), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
