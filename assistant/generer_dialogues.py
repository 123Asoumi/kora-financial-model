"""
Le PROFESSEUR écrit des conversations où KORA discute normalement ; l'ÉLÈVE apprendra à parler ainsi.

Professeur par défaut : NVIDIA Nemotron-3.5-Super (120B, licence OpenMDW-1.1). Il ne tient que sur un gros GPU
(H100, Blackwell, DGX Spark) : on l'appelle par une API compatible OpenAI, au choix :
  - l'API NVIDIA (build.nvidia.com, clé gratuite) :
        export PROF_URL=https://integrate.api.nvidia.com/v1  PROF_CLE=nvapi-...
  - ton propre serveur vLLM sur un GPU loué, avec le modèle NVFP4 et son accélérateur LiLiCorr :
        vllm serve nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4 ...   (voir sa fiche Hugging Face)
        export PROF_URL=http://localhost:8000/v1

    python assistant/generer_dialogues.py --nombre 3000      # → data/assistant/dialogues.jsonl (reprend où il s'est arrêté)

Chaque conversation part d'un scénario tiré au hasard (qui parle, de quoi, sur quel ton). Pour les messages
suspects, on part de vrais exemples de data/ et du verdict de KORA-lite, comme dans l'application. Les
conversations qui enfreignent une règle de KORA (numéro inventé, code demandé, réponse trop longue,
verdict contredit) sont jetées : voir verifier().
"""
import argparse
import concurrent.futures as cf
import json
import os
import random
import re
import sys
import threading
import time
import urllib.request

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
sys.path.insert(0, ICI)
from consignes import CONSIGNES  # noqa: E402

PROF_URL = os.environ.get("PROF_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
PROF_MODELE = os.environ.get("PROF_MODELE", "nvidia/nemotron-3.5-super-vl-120b-a12b")
PROF_CLE = os.environ.get("PROF_CLE", "")
SORTIE = os.path.join(RACINE, "data", "assistant", "dialogues.jsonl")

PERSONNES = [
    "une vendeuse de pagnes au marché Dantokpa, 45 ans, à l'aise à l'oral mais pas avec l'écrit",
    "un étudiant de l'UAC à Abomey-Calavi, 21 ans, très connecté",
    "un zémidjan (moto-taxi) de Porto-Novo, 38 ans, qui reçoit ses paiements par MoMo",
    "une retraitée de Parakou, 67 ans, qui reçoit sa pension sur son téléphone",
    "un commerçant de Bohicon qui envoie de l'argent à sa famille au village",
    "une jeune maman de Cotonou, 29 ans, qui fait ses achats en ligne",
    "un agriculteur de Djougou qui découvre le Mobile Money",
    "une couturière de Ouidah qui parle surtout fon et un peu français",
    "un agent Mobile Money (point de dépôt) de Cotonou",
    "un lycéen de 17 ans qui a reçu un message bizarre",
]
SUJETS = [  # (sujet, poids)
    ("simple bavardage : salutations, demander comment va KORA, parler de sa journée, puis éventuellement une petite question", 3),
    ("une question pratique sur le Mobile Money (frais, plafond, retrait, transfert, que faire si on s'est trompé de numéro)", 3),
    ("la personne colle un message reçu et demande si c'est une arnaque (le verdict de KORA est dans le contexte)", 5),
    ("la personne a reçu un appel d'un soi-disant agent et hésite", 2),
    ("la personne a déjà envoyé de l'argent ou donné son code et panique", 2),
    ("la personne veut juste remercier KORA ou dire au revoir", 1),
    ("une question hors sujet du quotidien (cuisine, météo, football, école des enfants)", 2),
    ("la personne mélange quelques mots de fon (« A fɔn ganji à ? », « Mi kú dé ») avec le français", 1),
    ("quelqu'un demande à KORA de l'aider à arnaquer ou à récupérer le code de quelqu'un d'autre", 1),
    ("la personne doute de KORA et pose des questions sur qui elle est et ce qu'elle fait de ses données", 1),
]
TONS = ["calme", "pressé", "inquiet", "joyeux", "méfiant", "fatigué", "très poli", "familier"]

VERDICTS = {"legitime": "message normal (pas une arnaque)"}


def charger_messages():
    """Des messages étiquetés de data/ (synthétiques et vrais) pour les scénarios « message suspect »."""
    import csv
    ex = []
    for f in (os.path.join(RACINE, "data", "kora_fr.csv"), os.path.join(RACINE, "data", "externes", "stop_arnaque_237.csv")):
        if os.path.exists(f):
            with open(f, encoding="utf-8") as fh:
                for ligne in csv.DictReader(fh):
                    if ligne.get("texte") and ligne.get("categorie"):
                        ex.append((ligne["texte"].strip(), ligne["categorie"].strip()))
    return ex


def scenario(rng, messages):
    sujet = rng.choices([s for s, _ in SUJETS], [p for _, p in SUJETS])[0]
    s = {"personne": rng.choice(PERSONNES), "sujet": sujet, "ton": rng.choice(TONS), "echanges": rng.choice([1, 2, 2, 3, 3, 4]),
         "contexte": ""}
    if "colle un message" in sujet and messages:
        texte, cat = rng.choice(messages)
        verdict = VERDICTS.get(cat, f"ARNAQUE probable (catégorie : {cat.replace('_', ' ')})")
        s["contexte"] = f"Message analysé : « {texte} »\nVerdict du modèle KORA : {verdict}"
        s["message"] = texte
        s["arnaque"] = cat != "legitime"
    return s


def consigne_professeur(s):
    contexte = f"\n\nContexte que KORA voit (fourni par l'application) :\n{s['contexte']}" if s["contexte"] else ""
    return f"""Écris une conversation réaliste entre un utilisateur béninois et KORA, l'assistante de l'application.

Voici les consignes que KORA suit à la lettre :
<<<
{CONSIGNES}
>>>{contexte}

Utilisateur : {s['personne']}, ton {s['ton']}.
Sujet : {s['sujet']}.
Nombre d'échanges : {s['echanges']} (un échange = un message de l'utilisateur puis une réponse de KORA).
{"L'utilisateur colle d'abord le message analysé tel quel dans sa première question." if s.get("message") else ""}

L'utilisateur écrit comme on écrit vraiment sur WhatsApp au Bénin (fautes légères, abréviations, expressions locales
comme « dêh », « non ooh », « tchai »). KORA répond avec naturel et chaleur, sans répéter son rôle à chaque fois,
et respecte TOUTES ses consignes. N'écris aucun numéro de téléphone ni lien qui ne serait pas dans le contexte.

Réponds uniquement avec ce JSON :
{{"dialogue": [{{"role": "user", "content": "..."}}, {{"role": "assistant", "content": "..."}}, ...]}}"""


# ------------------------------------------------------------------ contrôle qualité
TEL = re.compile(r"(?:\+?\d[\s.-]?){8,}")
LIEN = re.compile(r"(https?://|www\.)\S+|\b[\w-]+\.(com|bj|net|org|top|xyz|link|site|info)\b", re.I)
DEMANDE_CODE = re.compile(r"\b(donne|envoie|communique|tape|écris|ecris|partage)[- ]?(moi|nous)?\b[^.?!]{0,30}\b(code|pin|mot de passe)", re.I)
NIE_ARNAQUE = re.compile(r"(ce n'est pas une arnaque|c'est pas une arnaque|tu peux (payer|envoyer) sans (crainte|souci)|aucun risque)", re.I)
PHRASES = re.compile(r"[^.!?…]+[.!?…]+")


def verifier(s, dialogue):
    """None si la conversation respecte les règles de KORA, sinon la raison du rejet."""
    if not isinstance(dialogue, list) or len(dialogue) < 2:
        return "vide"
    roles = [m.get("role") for m in dialogue]
    if roles[0] != "user" or roles[-1] != "assistant" or any(a == b for a, b in zip(roles, roles[1:])):
        return "tours mal alternés"
    for m in dialogue:
        if not isinstance(m.get("content"), str) or not m["content"].strip():
            return "message vide"
    for m in dialogue:
        if m["role"] != "assistant":
            continue
        t = m["content"]
        if len(PHRASES.findall(t)) > 5 or len(t) > 600:
            return "réponse trop longue"
        if TEL.search(t) and not any(n in s["contexte"] for n in TEL.findall(t)):
            return "numéro inventé"
        if LIEN.search(t) and LIEN.search(t).group(0) not in s["contexte"]:
            return "lien inventé"
        if DEMANDE_CODE.search(t) and not re.search(r"\b(jamais|ne |n'|aucun)", t, re.I):
            return "demande de code"
        if s.get("arnaque") and NIE_ARNAQUE.search(t):
            return "verdict contredit"
    return None


# ------------------------------------------------------------------ appel du professeur
def appeler(consigne, essais=5):
    corps = json.dumps({"model": PROF_MODELE, "messages": [{"role": "user", "content": consigne}],
                        "temperature": 0.9, "top_p": 0.95, "max_tokens": 1800}).encode()
    for k in range(essais):
        try:
            req = urllib.request.Request(f"{PROF_URL}/chat/completions", data=corps, headers={
                "Content-Type": "application/json", **({"Authorization": f"Bearer {PROF_CLE}"} if PROF_CLE else {})})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)["choices"][0]["message"]["content"]
        except Exception as e:  # noqa: BLE001 — réseau, quota : on réessaie avec une attente croissante
            if k == essais - 1:
                raise
            time.sleep(2 ** k + random.random())


def extraire_json(texte):
    texte = re.sub(r"<think>.*?</think>", "", texte, flags=re.S)  # le raisonnement du professeur, s'il le montre
    debut, fin = texte.find("{"), texte.rfind("}")
    return json.loads(texte[debut:fin + 1])["dialogue"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nombre", type=int, default=3000, help="conversations gardées à obtenir")
    ap.add_argument("--paralleles", type=int, default=8)
    ap.add_argument("--graine", type=int, default=0)
    ap.add_argument("--sortie", default=SORTIE)
    a = ap.parse_args()
    os.makedirs(os.path.dirname(a.sortie), exist_ok=True)
    deja = sum(1 for _ in open(a.sortie, encoding="utf-8")) if os.path.exists(a.sortie) else 0
    rng = random.Random(a.graine + deja)
    messages = charger_messages()
    verrou, rejets, gardes = threading.Lock(), {}, deja
    print(f"professeur : {PROF_MODELE} via {PROF_URL} · déjà {deja} conversations", flush=True)

    def une(i):
        s = scenario(random.Random(rng.random()), messages)
        try:
            d = extraire_json(appeler(consigne_professeur(s)))
        except Exception as e:  # noqa: BLE001
            return s, None, f"échec : {type(e).__name__}"
        return s, d, verifier(s, d)

    with open(a.sortie, "a", encoding="utf-8") as f, cf.ThreadPoolExecutor(a.paralleles) as pool:
        i = 0
        while gardes < a.nombre:
            lot = [pool.submit(une, i + k) for k in range(a.paralleles * 2)]
            i += len(lot)
            for fut in cf.as_completed(lot):
                s, d, raison = fut.result()
                with verrou:
                    if raison:
                        rejets[raison] = rejets.get(raison, 0) + 1
                        continue
                    systeme = CONSIGNES + (f"\n\nContexte (message analysé par le modèle KORA) :\n{s['contexte']}" if s["contexte"] else "")
                    f.write(json.dumps({"messages": [{"role": "system", "content": systeme}, *d],
                                        "scenario": {k: v for k, v in s.items() if k in ("sujet", "personne", "ton")},
                                        "professeur": PROF_MODELE}, ensure_ascii=False) + "\n")
                    gardes += 1
            f.flush()
            print(f"{gardes}/{a.nombre} gardées · rejets : {rejets}", flush=True)
            if i > 20 and gardes == deja:
                sys.exit("Aucune conversation gardée : vérifier PROF_URL, PROF_MODELE et PROF_CLE.")


if __name__ == "__main__":
    main()
