"""
Teste Kumo Tabular (NVIDIA, modèle de fondation pour les tableaux) face à KORA-lite, avec le MÊME protocole
que lite/entrainer_kora_lite.py : validation croisée groupée à 5 plis, vrais messages jugés à part.

KORA-lite lit du TEXTE (n-grammes de caractères + régression logistique). Kumo Tabular lit des TABLEAUX de
nombres : on lui donne donc 24 colonnes calculées sur chaque message (les 14 indices de kora_lib.traits() et
10 mesures simples : longueur, chiffres, lien, numéros de téléphone, plus gros montant…), avec comme « contexte »
les messages déjà étiquetés du pli d'entraînement. Quatre variantes sont comparées :
  lr        KORA-lite seul (la référence)
  tab       Kumo seul, sur les 24 colonnes (il ne voit pas le texte)
  pile      Kumo sur les 24 colonnes + le risque de KORA-lite (calculé hors pli, pour ne pas tricher)
  moy_pile  la moyenne de lr et de pile

    pip install scikit-learn pandas numpy torch structured-data-models
    HF_HUB_DISABLE_XET=1 python lite/comparer_kumo_tabular.py            # taille « small » (110 Mo), processeur, ~6 min
    TAILLE=medium python lite/comparer_kumo_tabular.py                    # « medium » (246 Mo) ; « large » = 855 Mo

(HF_HUB_DISABLE_XET=1 : télécharge les poids sans le protocole Xet, utile derrière un proxy.)
Résultat : resultats/kumo_tabular_comparaison.json. Un intervalle de confiance à 95 % (rééchantillonnage des
vrais messages) dit si la différence avec KORA-lite se distingue du hasard : avec peu de vrais messages, rarement.
"""
import json
import os
import re
import sys
import time
import warnings

import numpy as np
import pandas as pd
import torch
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline

warnings.filterwarnings("ignore")
RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)
import kora_lib  # noqa: E402
from kora_lib import CATEGORIES, normaliser  # noqa: E402
import sdm  # noqa: E402

TAILLE = os.environ.get("TAILLE", "small")
CONTEXTE = int(os.environ.get("CONTEXTE", "3000"))  # lignes étiquetées données à Kumo (tous les vrais messages + des synthétiques)
ESTIMATEURS = int(os.environ.get("ESTIMATEURS", "4"))  # nombre de passes de Kumo, moyennées
POIDS_VRAIS_MESSAGES = 5  # comme lite/entrainer_kora_lite.py
BOOTSTRAP = 2000

fichiers = [os.path.join(RACINE, "data", "kora_fr.csv"), os.path.join(RACINE, "data", "externes", "stop_arnaque_237.csv")]
df = pd.concat([pd.read_csv(f) for f in fichiers], ignore_index=True).dropna(subset=["texte"]).reset_index(drop=True)
if "modele_id" not in df:
    df["modele_id"] = df.index.astype(str)
df["modele_id"] = df["modele_id"].fillna(pd.Series(df.index.astype(str), index=df.index)).astype(str)
df["source"] = df["source"].fillna("synthetique")
df["vrai"] = (df["source"] != "synthetique").values
df["poids"] = np.where(df["vrai"], float(POIDS_VRAIS_MESSAGES), 1.0)
df["x"] = df["texte"].map(normaliser)
ID = {c: i for i, c in enumerate(CATEGORIES)}
df["y"] = df["categorie"].map(ID)
arnaque = (df["y"] != ID["legitime"]).values.astype(int)
vrai = df["vrai"].values
groupes = df["modele_id"].values
print(f"{len(df)} messages ({int(vrai.sum())} vrais, dont {int(arnaque[vrai].sum())} arnaques) · Kumo Tabular « {TAILLE} »", flush=True)

URL = re.compile(r"(https?://|www\.|\b[\w-]+\.(top|com|net|xyz|co|bj|link|site|info|online|app)\b)", re.I)
TEL = re.compile(r"(?<!\d)(?:\+?229)?\s?(?:0?1)(?:[\s.-]?\d){8}(?!\d)")
NOMBRE = re.compile(r"\d[\d\s.]{2,}\d|\d{3,}")


def plus_gros_nombre(t):
    meilleur = 0.0
    for m in NOMBRE.findall(t):
        s = re.sub(r"[^\d]", "", m)
        if s and len(s) <= 9:
            meilleur = max(meilleur, float(s))
    return meilleur


def colonnes(texte):
    """24 nombres par message : les 14 indices de kora_lib.traits() puis 10 mesures simples."""
    t = str(texte)
    n = max(len(t), 1)
    return kora_lib.traits(t) + [
        len(t), len(t.split()), sum(c.isdigit() for c in t) / n, sum(c.isupper() for c in t) / n, t.count("!"),
        float(bool(URL.search(t))), len(TEL.findall(t)), float(np.log1p(plus_gros_nombre(t))),
        float(any(ord(c) > 0x1F000 for c in t)), len(re.findall(r"[.!?]", t)),
    ]


X = np.array([colonnes(t) for t in df["texte"]], dtype=np.float32)


def modele_texte():
    return make_pipeline(
        TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), min_df=2, sublinear_tf=True),
        LogisticRegression(max_iter=4000, C=1, class_weight="balanced"),
    )


def entrainer(idx):
    return modele_texte().fit(df["x"].values[idx], df["y"].values[idx], logisticregression__sample_weight=df["poids"].values[idx])


def risque(m, idx):
    return 1 - m.predict_proba(df["x"].values[idx])[:, ID["legitime"]]


appareil = torch.device("cpu")
kumo_modele = sdm.models.KumoTabular(task="classification", size=TAILLE, device=appareil)


def kumo(ctx, requetes, plus_ctx=None, plus_req=None):
    A, B = X[ctx], X[requetes]
    if plus_ctx is not None:
        A, B = np.column_stack([A, plus_ctx]), np.column_stack([B, plus_req])
    d = pd.DataFrame(np.vstack([A, B]), columns=[f"c{i}" for i in range(A.shape[1])])
    d["cible"] = np.concatenate([arnaque[ctx], np.zeros(len(requetes), int)])
    t = sdm.TableTensor.from_pandas(df=d, stypes=sdm.infer_stypes(d, overrides={"cible": "categorical"}), device=appareil)
    n = len(ctx)
    with torch.no_grad():
        p = kumo_modele(x_context=t[:n].drop_columns("cible"), y_context=t[:n, "cible"], x_query=t[n:].drop_columns("cible"), num_estimators=ESTIMATEURS)
    # la colonne « arnaque » est choisie par son nom : l'ordre des colonnes change selon les exemples du contexte
    return p.to_pandas()["1"].values.astype(float)


R = {k: np.full(len(df), np.nan) for k in ("lr", "tab", "pile", "moy_pile")}
tirage = np.random.default_rng(0)
t0 = time.time()
for k, (tr, te) in enumerate(GroupKFold(5).split(df, arnaque, groupes)):
    R["lr"][te] = risque(entrainer(tr), te)
    hors_pli = np.zeros(len(tr))  # le risque de KORA-lite sur l'entraînement, par un modèle qui n'a pas vu la ligne
    for a, b in GroupKFold(4).split(tr, arnaque[tr], groupes[tr]):
        hors_pli[b] = risque(entrainer(tr[a]), tr[b])
    vr, sy = tr[vrai[tr]], tr[~vrai[tr]]
    ctx = np.concatenate([vr, tirage.choice(sy, min(len(sy), max(0, CONTEXTE - len(vr))), replace=False)])
    place = {v: i for i, v in enumerate(tr)}
    R["tab"][te] = kumo(ctx, te)
    R["pile"][te] = kumo(ctx, te, plus_ctx=hors_pli[[place[v] for v in ctx]], plus_req=R["lr"][te])
    R["moy_pile"][te] = 0.5 * R["lr"][te] + 0.5 * R["pile"][te]
    print(f"pli {k + 1}/5 ({time.time() - t0:.0f} s)", flush=True)


def mesurer(r, masque):
    a, r = arnaque[masque], r[masque]
    m = {"auc": float(roc_auc_score(a, r)), "detection_a_5pct_de_fausses_alertes": float((r[a == 1] > np.quantile(r[a == 0], 0.95)).mean())}
    for s in (0.5, 0.7):
        m[f"detection_seuil_{s}"] = float((r[a == 1] >= s).mean())
        m[f"fausses_alertes_seuil_{s}"] = float((r[a == 0] >= s).mean())
    return {k: round(v, 4) for k, v in m.items()}


idx_vrais = np.where(vrai)[0]
res = {"taille": TAILLE, "contexte": CONTEXTE, "estimateurs": ESTIMATEURS, "vrais_messages": int(vrai.sum()),
       "vrais_arnaques": int(arnaque[vrai].sum()), "variantes": {}}
for nom, r in R.items():
    res["variantes"][nom] = {"vrais_messages": mesurer(r, vrai), "messages_synthetiques": mesurer(r, ~vrai)}

# La différence avec KORA-lite se distingue-t-elle du hasard ? On rééchantillonne les vrais messages (en gardant
# arnaques et normaux dans leurs proportions), 2000 fois, et on regarde l'écart de chaque variante avec KORA-lite.
rng = np.random.default_rng(1)
pos, neg = idx_vrais[arnaque[idx_vrais] == 1], idx_vrais[arnaque[idx_vrais] == 0]
ecarts = {nom: {"auc": [], "detection_5pct": []} for nom in ("tab", "pile", "moy_pile")}
for _ in range(BOOTSTRAP):
    ech = np.concatenate([rng.choice(pos, len(pos)), rng.choice(neg, len(neg))])
    m = np.zeros(len(df), bool)
    base = {}
    for nom in ("lr", "tab", "pile", "moy_pile"):
        a, r = arnaque[ech], R[nom][ech]
        auc = roc_auc_score(a, r)
        det = (r[a == 1] > np.quantile(r[a == 0], 0.95)).mean()
        if nom == "lr":
            base = {"auc": auc, "det": det}
        else:
            ecarts[nom]["auc"].append(auc - base["auc"])
            ecarts[nom]["detection_5pct"].append(det - base["det"])
res["ecart_avec_kora_lite_sur_les_vrais_messages"] = {
    nom: {m: {"moyenne": round(float(np.mean(v)), 4), "ic95": [round(float(np.percentile(v, 2.5)), 4), round(float(np.percentile(v, 97.5)), 4)],
              "distinct_du_hasard": bool(np.percentile(v, 2.5) > 0 or np.percentile(v, 97.5) < 0)} for m, v in mesures.items()}
    for nom, mesures in ecarts.items()
}
sortie = os.path.join(RACINE, "resultats", "kumo_tabular_comparaison.json")
json.dump(res, open(sortie, "w"), ensure_ascii=False, indent=1)
print(json.dumps(res["variantes"], indent=1))
print(json.dumps(res["ecart_avec_kora_lite_sur_les_vrais_messages"], indent=1))
print("→", os.path.relpath(sortie, RACINE))
