"""Lot 4, étape 3 : le paquet téléchargeable du cerveau renforcé.

    python lite/distillation/paquet.py <dossier de l'élève> <dossier de sortie> [--adopte] [--version 1.0.0]

Le paquet contient le modèle (ONNX int8 + tokenizer), le moteur (Transformers.js + ONNX Runtime en
WebAssembly, versions figées dans MOTEUR) et cerveau.json : version, catégories, seuils, mesures,
licences et, pour chaque fichier, taille et empreinte SHA-256. Le téléphone vérifie tout cela
(web/cerveau-fort.js). « adopte » vaut true seulement avec --adopte, à ne passer que si
resultats/distillation_mesure.json dit que l'élève bat KORA-lite sur les vrais messages.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import CATEGORIES, LONGUEUR_MAX, RACINE  # noqa: E402

MOTEUR = {
    "transformers": ("@huggingface/transformers", "4.3.2", {"package/dist/transformers.min.js": "moteur/transformers.min.js"}),
    "onnxruntime": ("onnxruntime-web", "1.31.0-dev.20260914-8d85527a0", {
        "package/dist/ort-wasm-simd-threaded.asyncify.mjs": "moteur/ort-wasm-simd-threaded.asyncify.mjs",
        "package/dist/ort-wasm-simd-threaded.asyncify.wasm": "moteur/ort-wasm-simd-threaded.asyncify.wasm"}),
}
CACHE_MOTEUR = os.path.join(RACINE, "modeles", "moteur")
FICHIERS_MODELE = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"]


def moteur():
    """Télécharge une fois (npm pack) les fichiers du moteur, aux versions figées. Renvoie {chemin du paquet: fichier local}."""
    sortie = {}
    for nom, (paquet, version, fichiers) in MOTEUR.items():
        manquants = [c for c in fichiers.values() if not os.path.exists(os.path.join(CACHE_MOTEUR, c))]
        if manquants:
            with tempfile.TemporaryDirectory() as tmp:
                subprocess.run(["npm", "pack", f"{paquet}@{version}", "--silent"], cwd=tmp, check=True, capture_output=True)
                tgz = [f for f in os.listdir(tmp) if f.endswith(".tgz")][0]
                with tarfile.open(os.path.join(tmp, tgz)) as t:
                    for interne, cible in fichiers.items():
                        os.makedirs(os.path.dirname(os.path.join(CACHE_MOTEUR, cible)), exist_ok=True)
                        with t.extractfile(interne) as src, open(os.path.join(CACHE_MOTEUR, cible), "wb") as dst:
                            shutil.copyfileobj(src, dst)
        sortie.update({c: os.path.join(CACHE_MOTEUR, c) for c in fichiers.values()})
    return sortie


def empreinte(chemin):
    h = hashlib.sha256()
    with open(chemin, "rb") as f:
        for bloc in iter(lambda: f.read(1 << 20), b""):
            h.update(bloc)
    return h.hexdigest()


def fabriquer(eleve, sortie, adopte=False, version="1.0.0", mesures=None):
    if os.path.exists(sortie):
        shutil.rmtree(sortie)
    copies = {c: os.path.join(eleve, c) for c in FICHIERS_MODELE}
    copies.update(moteur())
    fichiers = []
    for chemin, source in sorted(copies.items()):
        os.makedirs(os.path.dirname(os.path.join(sortie, chemin)) or sortie, exist_ok=True)
        shutil.copyfile(source, os.path.join(sortie, chemin))
        fichiers.append({"chemin": chemin, "taille": os.path.getsize(source), "sha256": empreinte(source)})
    seuils = json.load(open(os.path.join(RACINE, "web", "kora_lite.json")))["seuils"]
    # les catégories du paquet sont celles que le modèle sort vraiment (son config.json), pas la liste
    # courante de kora_lib : l'appli refuse un cerveau dont les catégories diffèrent des siennes
    id2label = json.load(open(os.path.join(eleve, "config.json"))).get("id2label")
    categories = [id2label[str(i)] for i in range(len(id2label))] if id2label else CATEGORIES
    m = {
        "nom": "KORA-eleve", "version": version, "format": 1, "adopte": bool(adopte),
        "categories": categories, "seuils": seuils, "longueur_max": LONGUEUR_MAX,
        "moteur": {"js": "moteur/transformers.min.js", "mjs": "moteur/ort-wasm-simd-threaded.asyncify.mjs",
                   "wasm": "moteur/ort-wasm-simd-threaded.asyncify.wasm"},
        "versions_moteur": {k: v[1] for k, v in MOTEUR.items()},
        "licences": {"modele": "MIT (élève issu d'afro-xlmr-mini, professeur afro-xlmr-large-76L, tous deux MIT)",
                     "transformers.js": "Apache-2.0", "onnxruntime-web": "MIT"},
        "mesures": mesures,
        "fichiers": fichiers,
    }
    json.dump(m, open(os.path.join(sortie, "cerveau.json"), "w"), ensure_ascii=False, indent=1)
    return m


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("eleve"); a.add_argument("sortie")
    a.add_argument("--adopte", action="store_true"); a.add_argument("--version", default="1.0.0")
    a.add_argument("--mesures", help="fichier resultats/distillation_*.json à recopier dans le manifeste")
    x = a.parse_args()
    mes = json.load(open(x.mesures)) if x.mesures else None
    m = fabriquer(x.eleve, x.sortie, x.adopte, x.version, mes)
    print(json.dumps({"version": m["version"], "adopte": m["adopte"], "taille_mo": round(sum(f["taille"] for f in m["fichiers"]) / 1e6, 1),
                      "fichiers": [(f["chemin"], f["taille"]) for f in m["fichiers"]]}, indent=1))
