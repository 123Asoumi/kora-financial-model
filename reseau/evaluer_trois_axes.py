"""
KORA-réseau : les trois modèles Kumo de NVIDIA, chacun sur un angle de la fraude Mobile Money, puis fusionnés.

  Axe 1 — l'instant    : Kumo Tabular lit une ligne de nombres sur la transaction (montant, heure, destinataire…)
  Axe 2 — le temps     : Kumo-Anomaly lit l'activité heure par heure de l'envoyeur et repère une rupture
  Axe 3 — le réseau    : Kumo Relational lit le graphe comptes ↔ transactions et propage le soupçon
                         depuis les comptes déjà signalés
  Fusion               : Kumo Tabular reçoit l'axe 1 + les scores des axes 2 et 3

DONNÉES SYNTHÉTIQUES (reseau/simuler_momo.py). Les chiffres disent si la mécanique fonctionne, pas combien
KORA détectera chez un vrai opérateur.

Protocole honnête :
  - coupure dans le temps : on apprend sur les jours 0-39, on juge sur les jours 40-59 (dont des réseaux nés
    après la coupure, jamais vus) ;
  - tout ce que KORA sait d'une transaction vient du passé (reseau/caracteristiques.py) ;
  - axe 3 : 40 % des comptes frauduleux connus avant la coupure sont « signalés » (une liste noire, ce que
    les opérateurs ont déjà) ; tous les autres comptes sont jugés par validation croisée, sans voir leur
    étiquette. On mesure à part les transactions vers un destinataire qui n'est PAS sur la liste noire ;
  - références classiques sur les mêmes données : gradient boosting (scikit-learn) et un écart statistique
    simple pour l'axe 2. Si Kumo ne fait pas mieux qu'elles, on le dit.

    HF_HUB_DISABLE_XET=1 python reseau/evaluer_trois_axes.py   # processeur : ~1 h 30 (axe 2), puis cache
"""
import json
import os
import sys
import time
import warnings

import numpy as np
import pandas as pd
import torch
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score

warnings.filterwarnings("ignore")
ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
sys.path.insert(0, ICI)
import caracteristiques as C  # noqa: E402
import simuler_momo  # noqa: E402
import sdm  # noqa: E402
from sdm import RelatedTables, TableTensor  # noqa: E402

torch.set_num_threads(os.cpu_count() or 4)
APPAREIL = "cuda" if torch.cuda.is_available() else "cpu"
COUPURE_JOUR = 40
CTX_NORMAUX = int(os.environ.get("CTX_NORMAUX", "1200"))
TEST_NORMAUX = int(os.environ.get("TEST_NORMAUX", "1800"))
FENETRE = 48  # heures d'historique lues par l'axe 2
ESTIMATEURS = 4
PART_SIGNALES = 0.4
CACHE = os.path.join(RACINE, "data", "transactions_simulees", "cache")
os.makedirs(CACHE, exist_ok=True)
rng = np.random.default_rng(0)
chrono = {}

# ------------------------------------------------------------------ données
comptes, tx = simuler_momo.simuler()
tx, X = C.instant(tx, comptes)
role = comptes["role"].values
fraudeur = role != "normal"
coupure = COUPURE_JOUR * 24
t = tx["t_heures"].values
evaluables = ((tx["nature"].isin(["transfert", "paiement"])) & (~fraudeur[tx["source"].values])
              & (comptes["type"].values[tx["source"].values] == "particulier") & (tx["scenario"] != "blanchiment")).values
y = tx["fraude"].values
avant, apres = evaluables & (t < coupure), evaluables & (t >= coupure)


def tirer(masque, n_normaux):
    pos = np.where(masque & (y == 1))[0]
    neg = np.where(masque & (y == 0))[0]
    return np.sort(np.concatenate([pos, rng.choice(neg, min(n_normaux, len(neg)), replace=False)]))


ctx, test = tirer(avant, CTX_NORMAUX), tirer(apres, TEST_NORMAUX)
if os.environ.get("ESSAI"):  # essai rapide du code : petit échantillon, résultats sans valeur
    ctx, test = np.sort(rng.choice(ctx, 80, replace=False)), np.sort(rng.choice(test, 80, replace=False))
print(f"{len(tx)} transactions simulées · contexte {len(ctx)} ({y[ctx].sum()} arnaques, jours 0-{COUPURE_JOUR - 1}) "
      f"· test {len(test)} ({y[test].sum()} arnaques, jours {COUPURE_JOUR}-59)", flush=True)

# ------------------------------------------------------------------ axe 3 : le réseau (Kumo Relational)
debut_reseau = comptes["debut_reseau"].values
connus = np.where(fraudeur & (debut_reseau < COUPURE_JOUR))[0]
signales = np.random.default_rng(1).choice(connus, int(len(connus) * PART_SIGNALES), replace=False)
est_signale = np.zeros(len(comptes))
est_signale[signales] = 1
passe = tx[t < coupure]
liens = passe.groupby(["source", "destination"]).agg(nb=("montant", "size"), montant=("montant", "sum"),
                                                       premier=("t_heures", "min"), dernier=("t_heures", "max")).reset_index()
liens["montant"] = np.log1p(liens["montant"])
n = len(comptes)
types = comptes["type"].values
table_comptes = TableTensor.from_columns({
    "compte_id": np.arange(n), "anciennete": comptes["anciennete_jours"].values + COUPURE_JOUR,
    "kyc": comptes["kyc"].values.astype(float), "agent": (types == "agent").astype(float),
    "commercant": (types == "commercant").astype(float), "signale": est_signale,
}, stypes={"compte_id": "id", "anciennete": "numerical", "kyc": "numerical", "agent": "numerical",
           "commercant": "numerical", "signale": "numerical"}, device=APPAREIL)
table_liens = TableTensor.from_columns({
    "lien_id": np.arange(len(liens)), "source": liens["source"].values, "destination": liens["destination"].values,
    "nb": liens["nb"].values.astype(float), "montant": liens["montant"].values,
    "premier": liens["premier"].values, "dernier": liens["dernier"].values,
}, stypes={"lien_id": "id", "source": "id", "destination": "id", "nb": "numerical", "montant": "numerical",
           "premier": "numerical", "dernier": "numerical"}, device=APPAREIL)
graphe = RelatedTables(
    tables={"comptes": table_comptes, "liens": table_liens},
    relationships=[dict(left_table="liens", left_columns="source", right_table="comptes", right_columns="compte_id"),
                   dict(left_table="liens", left_columns="destination", right_table="comptes", right_columns="compte_id")],
    task_links=[dict(task_columns="compte_id", table="comptes", table_columns="compte_id")],
)


def ids(ix):
    return TableTensor.from_columns({"compte_id": ix}, stypes={"compte_id": "id"}, device=APPAREIL)


fichier_rel = os.path.join(CACHE, "axe3_relational.npy")
if os.path.exists(fichier_rel):
    p_rel = np.load(fichier_rel)
else:
    t0 = time.time()
    relational = sdm.models.KumoRelational(task="classification", device=APPAREIL)
    a_juger = np.random.default_rng(2).permutation(np.setdiff1d(np.arange(n), signales))
    p_rel = est_signale.copy()
    plis = np.array_split(a_juger, 3)
    for k in range(3):
        q = plis[k]
        c = np.concatenate([plis[j] for j in range(3) if j != k])
        yc = TableTensor.from_columns({"y": fraudeur[c].astype(int)}, stypes={"y": "categorical"}, device=APPAREIL)
        with torch.no_grad():
            p = relational(x_context=ids(c), y_context=yc, x_query=ids(q), related_context_tables=graphe,
                           related_query_tables=graphe, num_hops=2, num_estimators=ESTIMATEURS)
        p_rel[q] = p.to_pandas()["1"].values
        print(f"axe 3 : pli {k + 1}/3 ({time.time() - t0:.0f} s)", flush=True)
    np.save(fichier_rel, p_rel)
    chrono["axe3_secondes_pour_tous_les_comptes"] = round(time.time() - t0, 1)

a_juger_mask = est_signale == 0
res_comptes = {
    "auc_comptes_frauduleux": round(float(roc_auc_score(fraudeur[a_juger_mask], p_rel[a_juger_mask])), 4),
    "comptes_juges": int(a_juger_mask.sum()), "dont_frauduleux": int(fraudeur[a_juger_mask].sum()),
    "signales_au_depart": int(len(signales)),
}
nes_tard = a_juger_mask & fraudeur & (debut_reseau >= COUPURE_JOUR)
res_comptes["score_moyen_mules_reseaux_nes_apres_coupure"] = round(float(p_rel[nes_tard].mean()), 3) if nes_tard.any() else None
res_comptes["score_moyen_fraudeurs_connus_non_signales"] = round(float(p_rel[a_juger_mask & fraudeur & (debut_reseau < COUPURE_JOUR)].mean()), 3)
res_comptes["score_moyen_comptes_normaux"] = round(float(p_rel[a_juger_mask & ~fraudeur].mean()), 3)
print("axe 3 (comptes) :", res_comptes, flush=True)

# ------------------------------------------------------------------ axe 2 : le temps (Kumo-Anomaly)
heures = simuler_momo.JOURS * 24
series = C.series_horaires(tx, n, heures)
choisis = np.concatenate([ctx, test])


def fenetre(i):
    """Les FENETRE dernières heures de l'envoyeur ; la dernière heure ne contient que ce qui précède la
    transaction, plus la transaction elle-même (rien du futur)."""
    s, h = int(tx.at[i, "source"]), int(t[i])
    w = np.zeros((FENETRE, 4), np.float32)
    lo = max(0, h - FENETRE + 1)
    w[FENETRE - (h - lo + 1):] = series[s, lo:h + 1]
    meme_heure = tx.iloc[max(0, i - 400):i + 1]
    meme_heure = meme_heure[(meme_heure["t_heures"].astype(int) == h)]
    sortants = meme_heure[meme_heure["source"] == s]
    entrants = meme_heure[meme_heure["destination"] == s]
    w[-1] = [np.log1p(sortants["montant"].sum()), len(sortants),
             X.loc[sortants.index, "premier_envoi_a_ce_destinataire"].sum(), np.log1p(entrants["montant"].sum())]
    return w


fenetres = np.stack([fenetre(i) for i in choisis])
# référence simple : de combien d'écarts-types la dernière heure s'écarte des 47 précédentes (somme sur les 4 mesures)
hist, der = fenetres[:, :-1], fenetres[:, -1]
z_simple = (np.abs(der - hist.mean(1)) / (hist.std(1) + 0.5)).sum(1)

fichier_anom = os.path.join(CACHE, f"axe2_anomaly_{len(choisis)}.npy")
if os.path.exists(fichier_anom):
    mae = np.load(fichier_anom)
else:
    anomaly = sdm.models.KumoAnomaly(device=APPAREIL)
    mae = np.zeros((len(choisis), FENETRE), np.float32)
    t0, lot = time.time(), 16
    gen = torch.Generator(device=APPAREIL).manual_seed(0)
    for a in range(0, len(choisis), lot):
        x = torch.tensor(fenetres[a:a + lot], device=APPAREIL)
        with torch.no_grad():
            out = anomaly(x, num_samples=1, num_steps=4, generator=gen)
        mae[a:a + lot] = out.numerical[..., 0].float().cpu().numpy()
        if (a // lot) % 20 == 0:
            print(f"axe 2 : {a + len(x)}/{len(choisis)} ({time.time() - t0:.0f} s)", flush=True)
    np.save(fichier_anom, mae)
    chrono["axe2_secondes_par_transaction"] = round((time.time() - t0) / len(choisis), 3)
# le score de la transaction : l'erreur de reconstruction de sa dernière heure, comparée au reste de la fenêtre
anom_brut = mae[:, -1]
anom_rel = mae[:, -1] / (np.median(mae[:, :-1], axis=1) + 1e-6)
A2 = {"anomalie_kumo": anom_rel, "anomalie_kumo_brute": anom_brut, "ecart_simple": z_simple}
place = {v: k for k, v in enumerate(choisis)}


def axe2(ix, nom):
    return A2[nom][[place[i] for i in ix]]


# ------------------------------------------------------------------ assemblage des colonnes
def colonnes(ix, avec_temps=False, avec_reseau=False, temps="anomalie_kumo"):
    m = X.iloc[ix].values
    extra = []
    if avec_temps:
        extra.append(axe2(ix, temps))
    if avec_reseau:
        d = tx["destination"].values[ix]
        extra += [p_rel[d], est_signale[d]]
    return np.column_stack([m] + extra).astype(np.float32) if extra else m.astype(np.float32)


tabular = sdm.models.KumoTabular(task="classification", size="small", device=APPAREIL)


def kumo_tabular(A, B):
    d = pd.DataFrame(np.vstack([A, B]), columns=[f"c{i}" for i in range(A.shape[1])])
    d["cible"] = np.concatenate([y[ctx], np.zeros(len(B), int)])
    tt = TableTensor.from_pandas(df=d, stypes=sdm.infer_stypes(d, overrides={"cible": "categorical"}), device=APPAREIL)
    k = len(A)
    t0 = time.time()
    with torch.no_grad():
        p = tabular(x_context=tt[:k].drop_columns("cible"), y_context=tt[:k, "cible"], x_query=tt[k:].drop_columns("cible"),
                    num_estimators=ESTIMATEURS)
    return p.to_pandas()["1"].values.astype(float), (time.time() - t0) / len(B)


def boosting(A, B):
    m = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, class_weight="balanced", random_state=0)
    return m.fit(A, y[ctx]).predict_proba(B)[:, 1]


R = {}
R["axe1_kumo_tabular"], v1 = kumo_tabular(colonnes(ctx), colonnes(test))
chrono["axe1_secondes_par_transaction"] = round(v1, 4)
R["axe2_kumo_anomaly_seul"] = axe2(test, "anomalie_kumo")
R["axe2_reference_ecart_simple"] = axe2(test, "ecart_simple")
R["axe3_kumo_relational_seul"] = p_rel[tx["destination"].values[test]]
R["axes_1_2_kumo"], _ = kumo_tabular(colonnes(ctx, True), colonnes(test, True))
R["axes_1_3_kumo"], _ = kumo_tabular(colonnes(ctx, False, True), colonnes(test, False, True))
R["kora_reseau_3_axes_kumo"], _ = kumo_tabular(colonnes(ctx, True, True), colonnes(test, True, True))
R["kora_reseau_axe2_simple"], _ = kumo_tabular(colonnes(ctx, True, True, "ecart_simple"), colonnes(test, True, True, "ecart_simple"))
R["reference_boosting_axe1"] = boosting(colonnes(ctx), colonnes(test))
R["reference_boosting_3_axes"] = boosting(colonnes(ctx, True, True), colonnes(test, True, True))
print("scores calculés", flush=True)

# ------------------------------------------------------------------ mesures
yt = y[test]
dest_signale = est_signale[tx["destination"].values[test]] == 1
scen = tx["scenario"].values[test]
nouveaux_reseaux = np.array([debut_reseau[d] >= COUPURE_JOUR if fraudeur[d] else False for d in tx["destination"].values[test]])


def mesurer(r, masque=None):
    masque = np.ones(len(yt), bool) if masque is None else masque
    a, s = yt[masque], r[masque]
    seuil = np.quantile(r[yt == 0], 0.99)  # seuil fixé pour 1 % de fausses alertes sur tous les normaux du test
    m = {"detection_a_1pct_fausses_alertes": float((s[a == 1] > seuil).mean())}
    if 0 < a.sum() < len(a):
        m["auc"] = float(roc_auc_score(a, s))
    return {k: round(v, 4) for k, v in m.items()}


resultats = {"avertissement": "données synthétiques (reseau/simuler_momo.py) : valide la mécanique, pas la performance réelle",
             "contexte": int(len(ctx)), "test": int(len(test)), "arnaques_test": int(yt.sum()),
             "axe3_comptes": res_comptes, "vitesse_processeur": chrono, "variantes": {}}
for nom, r in R.items():
    resultats["variantes"][nom] = {
        "tout_le_test": mesurer(r),
        "destinataire_pas_sur_liste_noire": mesurer(r, ~dest_signale),
        "reseaux_nes_apres_coupure": mesurer(r, (yt == 0) | nouveaux_reseaux),
        **{f"scenario_{s}": mesurer(r, (yt == 0) | (scen == s)) for s in ("faux_transfert", "frais_a_payer", "prise_de_compte")},
    }

# la fusion fait-elle mieux que l'axe 1 seul et que le boosting ? (rééchantillonnage du test, 1000 fois)
b = np.random.default_rng(1)
pos, neg = np.where(yt == 1)[0], np.where(yt == 0)[0]
duels = {"kora_reseau_3_axes_kumo vs axe1_kumo_tabular": [], "kora_reseau_3_axes_kumo vs reference_boosting_3_axes": [],
         "kora_reseau_3_axes_kumo vs kora_reseau_axe2_simple": []}
for _ in range(1000):
    e = np.concatenate([b.choice(pos, len(pos)), b.choice(neg, len(neg))])
    for k in duels:
        g, d = k.split(" vs ")
        duels[k].append(roc_auc_score(yt[e], R[g][e]) - roc_auc_score(yt[e], R[d][e]))
resultats["ecarts_auc_ic95"] = {k: {"moyenne": round(float(np.mean(v)), 4),
                                    "ic95": [round(float(np.percentile(v, 2.5)), 4), round(float(np.percentile(v, 97.5)), 4)]}
                               for k, v in duels.items()}
sortie = os.path.join(RACINE, "resultats", "kora_reseau_trois_axes.json" if not os.environ.get("ESSAI") else "essai.json")
json.dump(resultats, open(sortie, "w"), ensure_ascii=False, indent=1)
print(json.dumps({k: v["tout_le_test"] | {"hors_liste_noire": v["destinataire_pas_sur_liste_noire"]} for k, v in resultats["variantes"].items()}, indent=1))
print(json.dumps(resultats["ecarts_auc_ic95"], indent=1), json.dumps(chrono))
print("→", os.path.relpath(sortie, RACINE))
