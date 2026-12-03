"""
Ce que KORA-réseau sait d'une transaction AU MOMENT où l'utilisateur va la valider : uniquement le passé.

Trois familles, une par axe :
  - instant (axe 1, Kumo Tabular) : une ligne de nombres par transaction ;
  - séries (axe 2, Kumo-Anomaly) : l'activité heure par heure du compte qui envoie, sur la dernière semaine ;
  - graphe (axe 3, Kumo Relational) : les tables comptes ↔ transactions, avec les comptes déjà signalés.
"""
import numpy as np
import pandas as pd

COLONNES_INSTANT = [
    "montant_log", "heure", "nuit", "ecart_montant_habituel", "envois_24h", "heures_depuis_dernier_envoi",
    "premier_envoi_a_ce_destinataire", "anciennete_source", "anciennete_destination", "kyc_source",
    "kyc_destination", "destination_est_agent_ou_commercant", "recus_destination_7j", "recus_destination_24h",
    "part_reexpediee_destination",
]


def _compte_glissant(temps, groupes, fenetre):
    """Pour chaque ligne : nombre de lignes du même groupe dans les `fenetre` heures précédentes (strictement)."""
    sortie = np.zeros(len(temps))
    ordre = np.lexsort((temps, groupes))
    g, t = groupes[ordre], temps[ordre]
    debut = 0
    res = np.zeros(len(t))
    for i in range(len(t)):
        if i and g[i] != g[i - 1]:
            debut = i
        while t[debut] < t[i] - fenetre or g[debut] != g[i]:
            debut += 1
        res[i] = i - debut
    sortie[ordre] = res
    return sortie


def instant(tx, comptes):
    """Une ligne de nombres par transaction (axe 1). Tout est calculé avec les transactions ANTÉRIEURES."""
    tx = tx.sort_values("t_heures").reset_index(drop=True)
    c = comptes.set_index("compte_id")
    f = pd.DataFrame(index=tx.index)
    t = tx["t_heures"].values
    src, dst = tx["source"].values, tx["destination"].values
    f["montant_log"] = np.log1p(tx["montant"].values)
    f["heure"] = t % 24
    f["nuit"] = ((t % 24) < 5).astype(float)

    # habitude de montant de l'envoyeur : moyenne des log-montants de ses envois précédents
    g = tx.groupby("source")
    somme = g["montant"].transform(lambda s: np.log1p(s).cumsum().shift(1))
    nombre = g.cumcount()
    habitude = (somme / nombre.replace(0, np.nan)).values
    f["ecart_montant_habituel"] = np.nan_to_num(f["montant_log"].values - habitude, nan=0.0)
    f["envois_24h"] = _compte_glissant(t, src, 24.0)
    f["heures_depuis_dernier_envoi"] = np.nan_to_num(g["t_heures"].diff().values, nan=24 * 30).clip(0, 24 * 30)
    f["premier_envoi_a_ce_destinataire"] = (tx.groupby(["source", "destination"]).cumcount() == 0).astype(float).values
    f["anciennete_source"] = c.loc[src, "anciennete_jours"].values + t / 24
    f["anciennete_destination"] = c.loc[dst, "anciennete_jours"].values + t / 24
    f["kyc_source"] = c.loc[src, "kyc"].values
    f["kyc_destination"] = c.loc[dst, "kyc"].values
    f["destination_est_agent_ou_commercant"] = (c.loc[dst, "type"].values != "particulier").astype(float)
    f["recus_destination_7j"] = _compte_glissant(t, dst, 24 * 7.0)
    f["recus_destination_24h"] = _compte_glissant(t, dst, 24.0)

    # le destinataire réexpédie-t-il ce qu'il reçoit ? (signe d'une mule) : sortants / entrants, sur son passé
    flux = pd.concat([
        pd.DataFrame({"t": t, "compte": dst, "entre": tx["montant"].values, "sort": 0.0, "i": -1}),
        pd.DataFrame({"t": t, "compte": src, "entre": 0.0, "sort": tx["montant"].values, "i": -1}),
    ]).sort_values("t", kind="stable")
    flux["E"] = flux.groupby("compte")["entre"].cumsum() - flux["entre"]
    flux["S"] = flux.groupby("compte")["sort"].cumsum() - flux["sort"]
    d = pd.DataFrame({"t": t, "compte": dst, "ordre": np.arange(len(tx))}).sort_values("t", kind="stable")
    hist = flux[["t", "compte", "E", "S"]].sort_values("t", kind="stable")
    m = pd.merge_asof(d, hist, on="t", by="compte", allow_exact_matches=False).sort_values("ordre")
    f["part_reexpediee_destination"] = np.nan_to_num(m["S"].values / np.maximum(m["E"].values, 1.0), nan=0.0).clip(0, 5)
    return tx, f[COLONNES_INSTANT].astype(np.float32)


COLONNES_SERIE = ["montant_sortant_log", "envois", "nouveaux_destinataires", "montant_entrant_log"]


def series_horaires(tx, n_comptes, heures):
    """Activité heure par heure de chaque compte : tableau [compte, heure, 4]."""
    s = np.zeros((n_comptes, heures, 4), dtype=np.float32)
    h = np.minimum(tx["t_heures"].values.astype(int), heures - 1)
    src, dst, m = tx["source"].values, tx["destination"].values, tx["montant"].values
    nouveau = (tx.groupby(["source", "destination"]).cumcount() == 0).values
    np.add.at(s[:, :, 0], (src, h), m)
    np.add.at(s[:, :, 1], (src, h), 1)
    np.add.at(s[:, :, 2], (src, h), nouveau.astype(float))
    np.add.at(s[:, :, 3], (dst, h), m)
    s[:, :, 0] = np.log1p(s[:, :, 0])
    s[:, :, 3] = np.log1p(s[:, :, 3])
    return s
