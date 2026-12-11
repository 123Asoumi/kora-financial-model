"""Lot 4, étape 1 : affiner le professeur AfroXLMR-large (560 M, MIT) sur les messages KORA.

    python lite/distillation/professeur.py mesure   # sans vrais messages (pour la comparaison honnête)
    python lite/distillation/professeur.py final    # avec tout, pour le modèle livré

Le GPU n'est utile qu'ici (Colab T4 : ~5 min) ; sur processeur, compter ~1 h 15 par entraînement.
Sur GPU, tout le modèle est affiné ; sur processeur, les plongements de mots sont gelés (mémoire).
Réglages par variables d'environnement : KORA_PROFESSEUR (modèle de base), KORA_EPOQUES_PROF.
Sorties dans modeles/distillation/<mode>/ : le professeur, ses probabilités sur les textes de transfert
(transfert.csv) et sur les vrais messages (vrais.npy).
"""
import json
import math
import os
import sys
import time

import numpy as np
import torch
from sklearn.metrics import roc_auc_score
from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import APPAREIL, CATEGORIES, DOSSIER, GPU, LONGUEUR_MAX, lire, precision_mixte, risque, variantes, vers  # noqa: E402

BASE = os.environ.get("KORA_PROFESSEUR", "Davlan/afro-xlmr-large-76L")
EPOQUES = int(os.environ.get("KORA_EPOQUES_PROF", 3 if GPU else 2))
LOT, TAUX, GRAINE = 16, 1.5e-5, 0


def predire(modele, tok, textes, lot=64):
    modele.eval()
    sortie = []
    ordre = np.argsort([len(t) for t in textes])  # textes de longueur voisine ensemble : moins de remplissage
    with torch.no_grad():
        for i in range(0, len(textes), lot):
            idx = ordre[i:i + lot]
            x = vers(tok([textes[j] for j in idx], padding=True, truncation=True, max_length=LONGUEUR_MAX, return_tensors="pt"))
            with precision_mixte():
                z = modele(**x).logits
            sortie.append((idx, torch.softmax(z.float(), -1).cpu().numpy()))
    P = np.zeros((len(textes), len(CATEGORIES)), dtype=np.float32)
    for idx, p in sortie:
        P[idx] = p
    return P


def entrainer(entr):
    """Affine le professeur sur `entr` (colonnes texte, y, poids). Renvoie (modèle, tokenizer)."""
    torch.manual_seed(GRAINE)
    np.random.seed(GRAINE)
    tok = AutoTokenizer.from_pretrained(BASE)
    modele = AutoModelForSequenceClassification.from_pretrained(BASE, num_labels=len(CATEGORIES)).to(APPAREIL)
    if not GPU:
        # plongements de mots gelés : 256 M des 560 M paramètres, inutiles à bouger pour 5 catégories ;
        # économise ~3 Go de mémoire et accélère chaque pas sur processeur
        modele.get_input_embeddings().weight.requires_grad_(False)
    textes, y, poids = entr["texte"].tolist(), entr["y"].values, entr["poids"].values
    pas = EPOQUES * math.ceil(len(textes) / LOT)
    opt = torch.optim.AdamW([p for p in modele.parameters() if p.requires_grad], lr=TAUX, weight_decay=0.01)
    plan = get_linear_schedule_with_warmup(opt, int(0.1 * pas), pas)
    echelle = torch.amp.GradScaler("cuda", enabled=GPU)
    n, debut = 0, time.time()
    for ep in range(EPOQUES):
        modele.train()
        ordre = np.random.permutation(len(textes))
        for i in range(0, len(ordre), LOT):
            idx = ordre[i:i + LOT]
            x = vers(tok([textes[j] for j in idx], padding=True, truncation=True, max_length=LONGUEUR_MAX, return_tensors="pt"))
            with precision_mixte():
                z = modele(**x).logits
            perte = torch.nn.functional.cross_entropy(z.float(), vers(torch.tensor(y[idx])), reduction="none")
            w = vers(torch.tensor(poids[idx], dtype=torch.float32))
            perte = (perte * w).sum() / w.sum()
            echelle.scale(perte).backward()
            echelle.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(modele.parameters(), 1.0)
            echelle.step(opt); echelle.update(); plan.step(); opt.zero_grad()
            n += 1
            if n % 20 == 0:
                print(f"professeur · époque {ep + 1} · pas {n}/{pas} · perte {perte.item():.3f} · {(time.time() - debut) / 60:.0f} min", flush=True)
    return modele, tok


def main(mode):
    dossier = os.path.join(DOSSIER, mode)
    os.makedirs(dossier, exist_ok=True)
    entr, vrais = lire(mode)
    debut = time.time()
    modele, tok = entrainer(entr)
    modele.save_pretrained(os.path.join(dossier, "professeur"))
    tok.save_pretrained(os.path.join(dossier, "professeur"))

    Pv = predire(modele, tok, vrais["texte"].tolist())
    np.save(os.path.join(dossier, "vrais.npy"), Pv)
    a = (vrais["categorie"] != "legitime").values
    res = {"mode": mode, "base": BASE, "epoques": EPOQUES, "minutes": round((time.time() - debut) / 60, 1),
           "auc_vrais_messages": round(float(roc_auc_score(a, risque(Pv))), 4)}
    print(json.dumps(res), flush=True)

    transfert = variantes(entr["texte"].tolist())
    Pt = predire(modele, tok, transfert)
    import pandas as pd
    pd.DataFrame({"texte": transfert, **{c: Pt[:, k] for k, c in enumerate(CATEGORIES)}}).to_csv(os.path.join(dossier, "transfert.csv"), index=False)
    res["textes_transfert"] = len(transfert)
    res["minutes"] = round((time.time() - debut) / 60, 1)
    json.dump(res, open(os.path.join(dossier, "professeur.json"), "w"), indent=1)
    print(json.dumps(res), flush=True)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "mesure")
