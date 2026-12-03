"""
Simulateur de transactions Mobile Money pour KORA-réseau. DONNÉES SYNTHÉTIQUES : aucune transaction réelle.

Personne ne publie de transactions Mobile Money (secret bancaire). Pour construire et tester les trois axes
de KORA-réseau avant d'avoir les données d'un opérateur, on simule un petit pays : des comptes, leur vie
normale, et des réseaux d'arnaque, avec des mécanismes inspirés des arnaques réelles (fiches Stop Arnaque 237,
données/externes) :

  - comptes normaux : un rythme propre (heures, montants, fréquence), des proches à qui ils envoient de
    l'argent, des commerçants, des agents pour déposer et retirer ;
  - réseaux : un ou deux « collecteurs » et des « mules ». Les victimes envoient à une mule ; la mule
    transfère vite l'essentiel au collecteur, qui retire chez un agent. Une partie des mules sont des
    comptes anciens « loués » à leur propriétaire, pas seulement des numéros neufs ;
  - trois scénarios côté victime : faux transfert (on te demande de « rembourser »), faux gain / frais à
    payer (plusieurs petits paiements), prise de compte (le compte de la victime est vidé, souvent la nuit,
    en rafale).

Pour que le test ne soit pas trop facile : des comptes normaux font aussi des envois nocturnes, de gros
montants ou des envois à des inconnus, et les mules font des transactions normales pour passer inaperçues.

    python reseau/simuler_momo.py         # → data/transactions_simulees/{comptes,transactions}.csv (~10 s)
"""
import os

import numpy as np
import pandas as pd

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SORTIE = os.path.join(RACINE, "data", "transactions_simulees")

GRAINE = int(os.environ.get("GRAINE", "7"))
N_COMPTES = 3000
JOURS = 60
N_RESEAUX = 16
VICTIMES_PAR_RESEAU = (8, 26)  # nombre d'arnaques réussies par réseau, tiré dans cet intervalle


def simuler(graine=GRAINE):
    rng = np.random.default_rng(graine)
    n = N_COMPTES
    ids = np.arange(n)

    # ---------- les comptes ----------
    type_compte = rng.choice(["particulier", "commercant", "agent"], n, p=[0.88, 0.09, 0.03])
    anciennete = rng.gamma(2.0, 500, n).clip(5, 4000)  # âge du numéro, en jours, au premier jour simulé
    kyc = rng.choice([0, 1, 2], n, p=[0.25, 0.5, 0.25])  # niveau d'identification
    role = np.array(["normal"] * n, dtype=object)
    reseau = np.full(n, -1)

    particuliers = ids[type_compte == "particulier"]
    agents = ids[type_compte == "agent"]
    commercants = ids[type_compte == "commercant"]

    # réseaux d'arnaque : 1-2 collecteurs et 3-9 mules chacun ; certains ne démarrent qu'en fin de période
    libres = list(rng.permutation(particuliers))
    reseaux = []
    for r in range(N_RESEAUX):
        cols = [libres.pop() for _ in range(rng.integers(1, 3))]
        mules = [libres.pop() for _ in range(rng.integers(3, 10))]
        debut = int(rng.choice([0, 0, 0, 10, 25, 42]))  # quelques réseaux naissent tard : jamais vus avant
        for c in cols:
            role[c], reseau[c] = "collecteur", r
        for m in mules:
            role[m], reseau[m] = "mule", r
            if rng.random() < 0.6:  # numéro neuf (puce achetée pour l'occasion)…
                anciennete[m] = rng.uniform(1, 40) - debut
                kyc[m] = rng.choice([0, 1], p=[0.7, 0.3])
            # …sinon un compte ancien « loué » : rien d'anormal dans sa fiche
        reseaux.append({"collecteurs": cols, "mules": mules, "debut": debut})
    fraudeur = role != "normal"

    # ---------- habitudes de chaque compte ----------
    rythme = rng.gamma(1.5, 0.8, n).clip(0.05, 8)  # transactions sortantes par jour
    rythme[type_compte == "commercant"] *= 0.5
    montant_log = rng.normal(np.log(6000), 0.9, n)  # montant habituel (FCFA), en log
    montant_log[type_compte == "commercant"] += 0.8
    heure_pic = rng.normal(13, 3, n).clip(7, 21)
    noctambule = rng.random(n) < 0.08  # vrais comptes normaux qui envoient aussi la nuit
    proches = {i: rng.choice(particuliers, rng.integers(2, 9), replace=False) for i in ids}

    lignes = []

    def tx(t, src, dst, montant, nature, fraude=0, scenario=""):
        lignes.append((t, int(src), int(dst), float(round(montant, -1)), nature, fraude, scenario))

    def heure_de(i):
        if noctambule[i] and rng.random() < 0.25:
            return rng.uniform(0, 5)
        return float(np.clip(rng.normal(heure_pic[i], 2.5), 5.5, 23.5))

    # ---------- vie normale (y compris celle des fraudeurs, pour se cacher) ----------
    for i in ids:
        if type_compte[i] == "agent":
            continue
        for j in range(max(0, int(np.ceil(-anciennete[i]))), JOURS):  # pas avant la création du numéro
            for _ in range(rng.poisson(rythme[i] * (0.5 if fraudeur[i] else 1))):
                t = j * 24 + heure_de(i)
                u = rng.random()
                if u < 0.55:
                    dst, nature = rng.choice(proches[i]), "transfert"
                elif u < 0.8 and len(commercants):
                    dst, nature = rng.choice(commercants), "paiement"
                elif u < 0.93:
                    dst, nature = rng.choice(agents), "retrait"
                else:
                    dst, nature = rng.choice(particuliers), "transfert"  # envoi à un inconnu, normal aussi
                m = np.exp(rng.normal(montant_log[i], 0.6))
                if rng.random() < 0.03:
                    m *= rng.uniform(4, 15)  # grosse dépense ponctuelle (loyer, frais de scolarité…)
                tx(t, i, dst, m, nature)
            if rng.random() < rythme[i] * 0.15:  # dépôt chez un agent
                tx(j * 24 + heure_de(i), rng.choice(agents), i, np.exp(rng.normal(montant_log[i] + 1, 0.6)), "depot")

    # ---------- les arnaques ----------
    victimes_possibles = ids[(role == "normal") & (type_compte == "particulier")]
    for r, res in enumerate(reseaux):
        for _ in range(rng.integers(*VICTIMES_PAR_RESEAU)):
            v = rng.choice(victimes_possibles)
            mule = rng.choice(res["mules"])
            j = rng.integers(res["debut"], JOURS)
            scenario = rng.choice(["faux_transfert", "frais_a_payer", "prise_de_compte"], p=[0.45, 0.35, 0.2])
            base = np.exp(montant_log[v])
            envois = []
            if scenario == "faux_transfert":
                t = j * 24 + float(np.clip(rng.normal(14, 4), 6, 23))
                envois = [(t, mule, base * rng.uniform(1.5, 8))]
            elif scenario == "frais_a_payer":
                t = j * 24 + float(np.clip(rng.normal(15, 4), 6, 23))
                for k in range(rng.integers(2, 5)):  # « encore des frais pour débloquer ton gain »
                    t += rng.uniform(0.2, 5)
                    envois.append((t, mule if rng.random() < 0.7 else rng.choice(res["mules"]), base * rng.uniform(0.5, 3)))
            else:  # prise de compte : la nuit, en rafale, vers plusieurs mules
                t = j * 24 + rng.uniform(0, 5)
                for k in range(rng.integers(2, 6)):
                    t += rng.uniform(0.05, 0.6)
                    envois.append((t, rng.choice(res["mules"]), base * rng.uniform(2, 10)))
            for t, m, montant in envois:
                tx(t, v, m, montant, "transfert", 1, scenario)
                # la mule fait suivre 70-95 % au collecteur, vite ; le collecteur retire chez un agent
                t2 = t + rng.exponential(2)
                c = rng.choice(res["collecteurs"])
                part = montant * rng.uniform(0.7, 0.95)
                tx(t2, m, c, part, "transfert", 0, "blanchiment")
                tx(t2 + rng.exponential(4), c, rng.choice(agents), part * rng.uniform(0.9, 1), "retrait", 0, "blanchiment")

    t = pd.DataFrame(lignes, columns=["t_heures", "source", "destination", "montant", "nature", "fraude", "scenario"])
    t = t[(t["t_heures"] < JOURS * 24) & (t["source"] != t["destination"])].sort_values("t_heures").reset_index(drop=True)
    t.insert(0, "tx_id", np.arange(len(t)))
    t["t_heures"] = t["t_heures"].round(3)
    comptes = pd.DataFrame({
        "compte_id": ids, "type": type_compte, "anciennete_jours": anciennete.round(1), "kyc": kyc,
        "role": role, "reseau": reseau,
        "debut_reseau": [reseaux[r]["debut"] if r >= 0 else -1 for r in reseau],
    })
    return comptes, t


if __name__ == "__main__":
    os.makedirs(SORTIE, exist_ok=True)
    comptes, tx = simuler()
    comptes.to_csv(os.path.join(SORTIE, "comptes.csv"), index=False)
    tx.to_csv(os.path.join(SORTIE, "transactions.csv"), index=False)
    print(f"{len(comptes)} comptes ({(comptes.role != 'normal').sum()} fraudeurs dans {comptes.reseau.max() + 1} réseaux)")
    print(f"{len(tx)} transactions sur {JOURS} jours, dont {tx.fraude.sum()} payées par des victimes d'arnaque")
    print(tx[tx.fraude == 1].scenario.value_counts().to_string())
