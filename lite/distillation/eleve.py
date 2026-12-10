"""Lot 4, étape 2 : distiller le professeur dans un petit élève, l'exporter en ONNX int8, le juger.

    python lite/distillation/eleve.py mesure   # après professeur.py mesure : la comparaison honnête
    python lite/distillation/eleve.py final    # après professeur.py final : le modèle livré

L'élève part d'afro-xlmr-mini (MiniLM 12 couches, 384 dimensions, MIT), avec un vocabulaire réduit
(vocabulaire.py). Il apprend les probabilités du professeur (température 2) sur les textes de
transfert, plus la vraie catégorie des messages d'origine. Export ONNX, quantification int8
dynamique (onnxruntime), puis mesure sur les vrais messages : AUC, taille, temps par message.
Le résultat est écrit dans resultats/distillation_<mode>.json.
"""
import json
import math
import os
import sys
import time

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import roc_auc_score
from transformers import AutoModelForSequenceClassification, AutoTokenizer, PreTrainedTokenizerFast, get_linear_schedule_with_warmup

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import APPAREIL, CATEGORIES, DOSSIER, GPU, ID, LONGUEUR_MAX, RACINE, lire, precision_mixte, risque, vers  # noqa: E402
from vocabulaire import couper_plongements, reduire  # noqa: E402

BASE = "Davlan/afro-xlmr-mini"
EPOQUES, LOT, TAUX, TEMPERATURE, ALPHA, GRAINE = int(os.environ.get("KORA_EPOQUES", 4)), 32, 1e-4, 2.0, 0.5, 0


def predire_torch(modele, tok, textes, lot=64):
    modele.eval()
    P = np.zeros((len(textes), len(CATEGORIES)), dtype=np.float32)
    with torch.no_grad():
        for i in range(0, len(textes), lot):
            x = vers(tok(textes[i:i + lot], padding=True, truncation=True, max_length=LONGUEUR_MAX, return_tensors="pt"))
            with precision_mixte():
                z = modele(**x).logits
            P[i:i + lot] = torch.softmax(z.float(), -1).cpu().numpy()
    return P


def predire_onnx(chemin, tok, textes):
    import onnxruntime as ort
    o = ort.SessionOptions()
    o.intra_op_num_threads = 1  # un seul cœur : plus proche d'un téléphone moyen
    s = ort.InferenceSession(chemin, o, providers=["CPUExecutionProvider"])
    P, temps = [], []
    for t in textes:
        x = tok([t], truncation=True, max_length=LONGUEUR_MAX, return_tensors="np")
        d = time.perf_counter()
        z = s.run(None, {"input_ids": x["input_ids"].astype(np.int64), "attention_mask": x["attention_mask"].astype(np.int64)})[0][0]
        temps.append((time.perf_counter() - d) * 1000)
        e = np.exp(z - z.max())
        P.append(e / e.sum())
    return np.array(P), temps


def juger(v, P):
    a = (v["categorie"] != "legitime").values
    r = risque(P)
    m = {"auc": round(float(roc_auc_score(a, r)), 4)}
    for l in ("fr", "en"):
        k = (v["langue"] == l).values
        if k.sum() and len(set(a[k])) == 2:
            m[f"auc_{l}"] = round(float(roc_auc_score(a[k], r[k])), 4)
    for s in (0.5, 0.7):
        m[f"seuil_{s}"] = {"detection": round(float((r[a] >= s).mean()), 4), "fausses_alertes": round(float((r[~a] >= s).mean()), 4)}
    return m


def kora_lite(entr, v):
    """KORA-lite entraîné sur exactement les mêmes messages (même recette que lite/entrainer_kora_lite.py)."""
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from kora_lib import normaliser

    def nm(voc=None):
        return make_pipeline(TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), min_df=2, sublinear_tf=True, vocabulary=voc),
                             LogisticRegression(max_iter=4000, C=1, class_weight="balanced"))
    x = entr["texte"].map(normaliser)
    m = nm().fit(x, entr["y"], logisticregression__sample_weight=entr["poids"].values)
    vec, clf = m.steps[0][1], m.steps[1][1]
    noms = vec.get_feature_names_out()
    g = sorted(noms[np.argsort(-np.abs(clf.coef_).max(0), kind="stable")[:10000]])
    m = nm(g).fit(x, entr["y"], logisticregression__sample_weight=entr["poids"].values)
    return m.predict_proba(v["texte"].map(normaliser))


def preparer_eleve(textes, sortie):
    """afro-xlmr-mini avec le vocabulaire réduit aux textes donnés ; tokenizer écrit dans `sortie`."""
    from huggingface_hub import hf_hub_download
    tok0 = AutoTokenizer.from_pretrained(BASE)
    tj, anciens = reduire(json.load(open(hf_hub_download(BASE, "tokenizer.json"))), textes, tok0)
    os.makedirs(os.path.join(sortie, "onnx"), exist_ok=True)
    json.dump(tj, open(os.path.join(sortie, "tokenizer.json"), "w"), ensure_ascii=False)
    tok = PreTrainedTokenizerFast(tokenizer_file=os.path.join(sortie, "tokenizer.json"), bos_token="<s>", eos_token="</s>",
                                  unk_token="<unk>", pad_token="<pad>", mask_token="<mask>", model_max_length=LONGUEUR_MAX)
    tok.save_pretrained(sortie)
    modele = AutoModelForSequenceClassification.from_pretrained(BASE, num_labels=len(CATEGORIES))
    modele = couper_plongements(modele, anciens)
    modele.config.id2label = dict(enumerate(CATEGORIES))
    modele.config.label2id = ID
    return modele.to(APPAREIL), tok, anciens


def former(modele, tok, textes, dur, poids, Q=None, epoques=None):
    """Distillation (Q = probabilités du professeur) ou, sans Q, apprentissage direct des catégories."""
    epoques = epoques or EPOQUES
    alpha = ALPHA if Q is not None else 0.0
    pas = epoques * math.ceil(len(textes) / LOT)
    opt = torch.optim.AdamW(modele.parameters(), lr=TAUX, weight_decay=0.01)
    plan = get_linear_schedule_with_warmup(opt, int(0.06 * pas), pas)
    logQ = vers(torch.log(torch.tensor(Q).clamp_min(1e-6))) if Q is not None else None
    echelle = torch.amp.GradScaler("cuda", enabled=GPU)
    debut, n = time.time(), 0
    for ep in range(epoques):
        modele.train()
        ordre = np.random.permutation(len(textes))
        for i in range(0, len(ordre), LOT):
            idx = ordre[i:i + LOT]
            x = vers(tok([textes[j] for j in idx], padding=True, truncation=True, max_length=LONGUEUR_MAX, return_tensors="pt"))
            with precision_mixte():
                z = modele(**x).logits.float()
            y = vers(torch.tensor(dur[idx]))
            ce = torch.nn.functional.cross_entropy(z, y.clamp_min(0), reduction="none") * (y >= 0)
            if logQ is not None:
                cible = torch.softmax(logQ[idx] / TEMPERATURE, -1)
                kl = torch.nn.functional.kl_div(torch.log_softmax(z / TEMPERATURE, -1), cible, reduction="none").sum(-1) * TEMPERATURE ** 2
            else:
                kl = torch.zeros_like(ce)
            w = vers(torch.tensor(poids[idx]))
            perte = ((alpha * kl + (1 - alpha) * ce) * w).sum() / w.sum()
            echelle.scale(perte).backward()
            echelle.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(modele.parameters(), 1.0)
            echelle.step(opt); echelle.update(); plan.step(); opt.zero_grad()
            n += 1
            if n % 100 == 0:
                print(f"époque {ep + 1} · pas {n}/{pas} · perte {perte.item():.3f} · {(time.time() - debut) / 60:.0f} min", flush=True)
    return round((time.time() - debut) / 60, 1)


def exporter(modele, tok, sortie):
    """Export ONNX (sur processeur), puis quantification int8 dynamique. Renvoie (fp32, int8)."""
    os.makedirs(os.path.join(sortie, "onnx"), exist_ok=True)
    modele = modele.cpu().float().eval()
    x = tok(["Exemple de message"], return_tensors="pt")
    brut = os.path.join(sortie, "onnx", "model.onnx")
    torch.onnx.export(modele, (x["input_ids"], x["attention_mask"]), brut, input_names=["input_ids", "attention_mask"],
                      output_names=["logits"], dynamic_axes={"input_ids": {0: "lot", 1: "jetons"}, "attention_mask": {0: "lot", 1: "jetons"},
                                                             "logits": {0: "lot"}}, opset_version=17, dynamo=False)
    from onnxruntime.quantization import QuantType, quantize_dynamic
    q = os.path.join(sortie, "onnx", "model_quantized.onnx")
    quantize_dynamic(brut, q, weight_type=QuantType.QInt8)
    modele.to(APPAREIL)
    return brut, q


def main(mode):
    torch.manual_seed(GRAINE)
    np.random.seed(GRAINE)
    dossier = os.path.join(DOSSIER, mode)
    entr, vrais = lire(mode)
    tr = pd.read_csv(os.path.join(dossier, "transfert.csv"))
    if mode == "essai":  # essai rapide de la chaîne (tests) : 300 messages tirés au hasard
        entr = entr.sample(300, random_state=0).reset_index(drop=True)
    textes = tr["texte"].astype(str).tolist()
    Q = tr[CATEGORIES].values.astype(np.float32)
    dur = np.full(len(textes), -1)
    dur[: len(entr)] = entr["y"].values  # les premiers textes de transfert sont les messages d'origine
    poids = np.ones(len(textes), dtype=np.float32)
    poids[: len(entr)] = entr["poids"].values

    modele, tok, anciens = preparer_eleve(textes, os.path.join(dossier, "eleve"))
    sortie = os.path.join(dossier, "eleve")
    minutes = former(modele, tok, textes, dur, poids, Q)
    modele.save_pretrained(sortie)

    brut, q = exporter(modele, tok, sortie)

    # 4. jugement sur les vrais messages
    Pt = predire_torch(modele, tok, vrais["texte"].tolist())
    Pq, temps = predire_onnx(q, tok, vrais["texte"].tolist())
    Pk = kora_lite(entr, vrais)
    prof = os.path.join(dossier, "vrais.npy")
    res = {
        "mode": mode,
        "vrais_messages_a_l_entrainement": mode != "mesure",
        "eleve": {"base": BASE, "vocabulaire": len(anciens), "parametres_millions": round(sum(p.numel() for p in modele.parameters()) / 1e6, 1),
                  "epoques": EPOQUES, ("minutes_entrainement_gpu" if GPU else "minutes_entrainement_processeur"): minutes, "textes_transfert": len(textes)},
        "taille_onnx_int8_mo": round(os.path.getsize(q) / 1e6, 1),
        "taille_onnx_fp32_mo": round(os.path.getsize(brut) / 1e6, 1),
        "temps_par_message_ms_1_coeur_serveur": {"median": round(float(np.median(temps)), 1), "p95": round(float(np.percentile(temps, 95)), 1)},
        "vrais_messages": {
            "kora_lite": juger(vrais, Pk),
            "professeur_afroxlmr_large": juger(vrais, np.load(prof)) if os.path.exists(prof) else None,
            "eleve_fp32": juger(vrais, Pt),
            "eleve_int8": juger(vrais, Pq),
            "moyenne_eleve_int8_et_kora_lite": juger(vrais, (Pq + Pk) / 2),
        },
    }
    res["eleve_bat_kora_lite"] = res["vrais_messages"]["eleve_int8"]["auc"] > res["vrais_messages"]["kora_lite"]["auc"]
    json.dump(res, open(os.path.join(RACINE, "resultats", f"distillation_{mode}.json"), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "mesure")
