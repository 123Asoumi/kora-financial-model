"""
KORA-réseau en production : noter une transaction AVANT que l'utilisateur la valide.

Côté serveur (opérateur Mobile Money, ou Space Hugging Face avec GPU) : les trois modèles Kumo pèsent
~270 Mo et KumoAnomaly est lent sans GPU. Le téléphone garde KORA-lite (les messages) ; KORA-réseau
ajoute ce que le téléphone ne voit pas : le compte du destinataire, son réseau, l'historique de l'envoyeur.

    from reseau.kora_reseau import KoraReseau
    kora = KoraReseau(comptes, transactions_passees, comptes_signales, exemples_etiquetes)
    kora.actualiser_reseau()                    # axe 3 : une fois par jour (lent), pas à chaque transaction
    verdict = kora.noter(nouvelle_transaction)  # axes 1 + 2 + fusion : à chaque transaction
    # → {"risque": 0.93, "decision": "bloquer", "raisons": {"instant": .., "temps": .., "reseau": ..}}

Les tables attendues sont celles de reseau/simuler_momo.py (mêmes colonnes) : un opérateur n'a qu'à
exporter ses données sous cette forme.
"""
import os
import sys

import numpy as np
import pandas as pd
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import caracteristiques as C  # noqa: E402
import sdm  # noqa: E402
from sdm import RelatedTables, TableTensor  # noqa: E402

SEUIL_BLOQUER = 0.70  # comme SEUIL_ARNAQUE de KORA-lite
SEUIL_PREVENIR = 0.40
FENETRE = 48


class KoraReseau:
    def __init__(self, comptes, transactions, signales, exemples, appareil=None):
        """comptes, transactions : tables de l'opérateur ; signales : identifiants de comptes déjà connus comme
        frauduleux ; exemples : {tx_id: 0/1} — des transactions PASSÉES (déjà dans « transactions ») dont on sait
        si c'étaient des arnaques ; elles servent d'exemples (contexte) à Kumo Tabular."""
        self.appareil = appareil or ("cuda" if torch.cuda.is_available() else "cpu")
        self.comptes = comptes.reset_index(drop=True)
        self.tx = transactions.sort_values("t_heures").reset_index(drop=True)
        self.signale = np.zeros(len(comptes))
        self.signale[np.asarray(list(signales), int)] = 1
        self.exemples = exemples
        self.p_reseau = self.signale.copy()
        self.tabular = sdm.models.KumoTabular(task="classification", size="small", device=self.appareil)
        self.anomaly = sdm.models.KumoAnomaly(device=self.appareil)
        self.relational = None

    # ---------------- axe 3 : le réseau, recalculé périodiquement
    def actualiser_reseau(self, comptes_etiquetes=None):
        """Note chaque compte d'après sa place dans le graphe. comptes_etiquetes : {compte_id: 0/1} connus
        (enquêtes, plaintes) qui servent d'exemples ; par défaut les signalés et un échantillon de comptes."""
        if self.relational is None:
            self.relational = sdm.models.KumoRelational(task="classification", device=self.appareil)
        n = len(self.comptes)
        liens = self.tx.groupby(["source", "destination"]).agg(
            nb=("montant", "size"), montant=("montant", "sum"), premier=("t_heures", "min"), dernier=("t_heures", "max")).reset_index()
        types = self.comptes["type"].values
        maintenant = self.tx["t_heures"].max() / 24
        graphe = RelatedTables(
            tables={
                "comptes": TableTensor.from_columns({
                    "compte_id": np.arange(n), "anciennete": self.comptes["anciennete_jours"].values + maintenant,
                    "kyc": self.comptes["kyc"].values.astype(float), "agent": (types == "agent").astype(float),
                    "commercant": (types == "commercant").astype(float), "signale": self.signale},
                    stypes={"compte_id": "id", **{k: "numerical" for k in ("anciennete", "kyc", "agent", "commercant", "signale")}},
                    device=self.appareil),
                "liens": TableTensor.from_columns({
                    "lien_id": np.arange(len(liens)), "source": liens["source"].values, "destination": liens["destination"].values,
                    "nb": liens["nb"].values.astype(float), "montant": np.log1p(liens["montant"].values),
                    "premier": liens["premier"].values, "dernier": liens["dernier"].values},
                    stypes={"lien_id": "id", "source": "id", "destination": "id",
                            **{k: "numerical" for k in ("nb", "montant", "premier", "dernier")}}, device=self.appareil),
            },
            relationships=[dict(left_table="liens", left_columns="source", right_table="comptes", right_columns="compte_id"),
                           dict(left_table="liens", left_columns="destination", right_table="comptes", right_columns="compte_id")],
            task_links=[dict(task_columns="compte_id", table="comptes", table_columns="compte_id")],
        )
        etiquetes = dict(comptes_etiquetes or {})
        ctx = np.array(sorted(etiquetes), int)
        requetes = np.setdiff1d(np.where(self.signale == 0)[0], ctx)
        ids = lambda ix: TableTensor.from_columns({"compte_id": ix}, stypes={"compte_id": "id"}, device=self.appareil)  # noqa: E731
        yc = TableTensor.from_columns({"y": np.array([etiquetes[i] for i in ctx], int)}, stypes={"y": "categorical"}, device=self.appareil)
        with torch.no_grad():
            p = self.relational(x_context=ids(ctx), y_context=yc, x_query=ids(requetes), related_context_tables=graphe,
                                related_query_tables=graphe, num_hops=2, num_estimators=4)
        self.p_reseau[requetes] = p.to_pandas()["1"].values
        self.p_reseau[ctx] = [etiquetes[i] for i in ctx]
        return self.p_reseau

    # ---------------- axes 1 et 2 + fusion : à chaque transaction
    def _lignes(self, nouvelles=None, tx_ids=None):
        """Les colonnes de la fusion, soit pour de nouvelles transactions (ajoutées à l'historique), soit pour
        des transactions déjà dans l'historique (tx_ids)."""
        if nouvelles is not None:
            tout = pd.concat([self.tx.assign(_cible=0), nouvelles.assign(_cible=1)], ignore_index=True)
        else:
            tout = self.tx.assign(_cible=self.tx["tx_id"].isin(set(tx_ids)).astype(int))
        tri, X = C.instant(tout, self.comptes)
        idx = np.where(tri["_cible"].values == 1)[0]
        if tx_ids is not None:  # dans l'ordre demandé
            pos = dict(zip(tri["tx_id"].values[idx], idx))
            idx = np.array([pos[i] for i in tx_ids])
        series = C.series_horaires(tri, len(self.comptes), int(tri["t_heures"].max()) + 1)
        f = []
        for i in idx:
            s, h = int(tri.at[i, "source"]), int(tri.at[i, "t_heures"])
            w = np.zeros((FENETRE, 4), np.float32)
            lo = max(0, h - FENETRE + 1)
            w[FENETRE - (h - lo + 1):] = series[s, lo:h + 1]
            f.append(w)
        f = np.stack(f)
        mae = np.zeros(f.shape[:2], np.float32)
        for a in range(0, len(f), 16):  # par lots, pour la mémoire
            with torch.no_grad():
                out = self.anomaly(torch.tensor(f[a:a + 16], device=self.appareil), num_samples=1, num_steps=4)
            mae[a:a + 16] = out.numerical[..., 0].float().cpu().numpy()
        temps = mae[:, -1] / (np.median(mae[:, :-1], axis=1) + 1e-6)
        d = tri["destination"].values[idx]
        return np.column_stack([X.iloc[idx].values, temps, self.p_reseau[d], self.signale[d]]).astype(np.float32), temps, self.p_reseau[d]

    def noter(self, nouvelles):
        """nouvelles : DataFrame de transactions à valider (colonnes source, destination, montant, t_heures, nature)."""
        A, _, _ = self._lignes_exemples()
        B, temps, reseau = self._lignes(nouvelles)
        d = pd.DataFrame(np.vstack([A, B]), columns=[f"c{i}" for i in range(A.shape[1])])
        d["cible"] = np.concatenate([np.array(list(self.exemples.values()), int), np.zeros(len(B), int)])
        tt = TableTensor.from_pandas(df=d, stypes=sdm.infer_stypes(d, overrides={"cible": "categorical"}), device=self.appareil)
        k = len(A)
        with torch.no_grad():
            p = self.tabular(x_context=tt[:k].drop_columns("cible"), y_context=tt[:k, "cible"],
                             x_query=tt[k:].drop_columns("cible"), num_estimators=4).to_pandas()["1"].values
        return [{"risque": round(float(r), 3),
                 "decision": "bloquer" if r >= SEUIL_BLOQUER else "prevenir" if r >= SEUIL_PREVENIR else "laisser_passer",
                 "raisons": {"temps_rupture": round(float(a), 2), "reseau_destinataire": round(float(b), 3)}}
                for r, a, b in zip(p, temps, reseau)]

    def _lignes_exemples(self):
        if not hasattr(self, "_cache_exemples"):
            self._cache_exemples = self._lignes(tx_ids=list(self.exemples))
        return self._cache_exemples
