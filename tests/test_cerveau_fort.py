"""
Lot 4 : le cerveau renforcé (élève distillé d'AfroXLMR-large, ONNX int8, Transformers.js).

1. La logique (web/cerveau-fort.js) : accord, Wi-Fi, empreintes SHA-256, autotest, repli sur
   KORA-lite, modèle non adopté jamais proposé (tests/cerveau_fort.mjs, Node.js seul).
2. Le vrai moteur dans Chromium avec le minuscule modèle de test : mêmes probabilités que
   Python/onnxruntime, fonctionne sans réseau (tests/cerveau_navigateur.mjs), et le parcours complet
   dans l'appli : Paramètres → Télécharger → verdict hors ligne → Retirer (tests/cerveau_appli.mjs). Sauté si Node.js,
   Playwright ou le moteur (npm pack, réseau) manquent.
3. L'appli de base ne grossit pas : aucun modèle ONNX ni moteur ONNX Runtime dans web/.
4. Le tokenizer réduit donne les mêmes jetons que ceux enregistrés (si la bibliothèque tokenizers est là).
"""
import json
import os
import shutil
import subprocess
import sys

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST = os.path.join(RACINE, "tests", "cerveau_test")


def node():
    n = shutil.which("node")
    if not n:
        pytest.skip("Node.js absent")
    return n


def test_logique_du_cerveau():
    r = subprocess.run([node(), os.path.join("tests", "cerveau_fort.mjs")], capture_output=True, text=True, cwd=RACINE, timeout=120)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr


def test_vrai_moteur_dans_le_navigateur():
    n = node()
    if subprocess.run([n, "-e", "require('playwright')"], capture_output=True, cwd=RACINE).returncode:
        pytest.skip("Playwright absent (npm install -g playwright)")
    sys.path.insert(0, os.path.join(RACINE, "lite", "distillation"))
    try:
        import paquet
        paquet.fabriquer(TEST, os.path.join(RACINE, "modeles", "paquet_test"), adopte=True, version="0.0.1")
    except Exception as e:  # pas de réseau pour npm pack : le moteur n'est pas disponible
        pytest.skip(f"moteur indisponible ({e})")
    for scenario in ("cerveau_navigateur.mjs", "cerveau_appli.mjs"):
        r = subprocess.run([n, os.path.join("tests", scenario)], capture_output=True, text=True, cwd=RACINE, timeout=600)
        print(r.stdout)
        assert r.returncode == 0, scenario + "\n" + r.stdout + r.stderr


def test_appli_de_base_sans_gros_modele():
    """Tout modèle de plus de 5 Mo est téléchargé à la demande : rien de tel dans web/ (donc dans l'APK)."""
    trop_gros, interdits = [], []
    for dossier, _, fichiers in os.walk(os.path.join(RACINE, "web")):
        for f in fichiers:
            chemin = os.path.join(dossier, f)
            rel = os.path.relpath(chemin, RACINE)
            if f.endswith(".onnx") or f.startswith("ort-wasm") or f.startswith("transformers"):
                interdits.append(rel)
            if os.path.getsize(chemin) > 5 * 1000 * 1000 and "tesseract" not in rel:
                trop_gros.append(rel)
    assert not interdits, f"le cerveau renforcé ne doit pas être livré dans l'appli : {interdits}"
    assert not trop_gros, f"fichiers de plus de 5 Mo dans l'appli : {trop_gros}"


def test_cerveau_desactive_par_defaut_ou_adopte():
    """L'adresse du cerveau est vide tant qu'aucun élève n'a battu KORA-lite (resultats/distillation_*.json)."""
    config = open(os.path.join(RACINE, "web", "config.js"), encoding="utf-8").read()
    ligne = [l for l in config.splitlines() if l.startswith("export const CERVEAU_FORT_EN_LIGNE")][0]
    if ligne.endswith('""'):
        return
    # la mesure qui décide : professeur et élève refaits dans chaque pli (GPU, notebook 06), sinon la mesure sans vrais messages
    cv = os.path.join(RACINE, "resultats", "distillation_cv_professeur.json")
    chemin = cv if os.path.exists(cv) else os.path.join(RACINE, "resultats", "distillation_mesure.json")
    mesure = json.load(open(chemin, encoding="utf-8"))
    assert not mesure.get("essai"), "une mesure d'essai ne peut pas faire adopter le cerveau"
    assert mesure["eleve_bat_kora_lite"], f"cerveau proposé alors que l'élève ne bat pas KORA-lite ({os.path.basename(chemin)})"


def test_jetons_du_tokenizer_reduit():
    tokenizers = pytest.importorskip("tokenizers")
    tok = tokenizers.Tokenizer.from_file(os.path.join(TEST, "tokenizer.json"))
    for a in json.load(open(os.path.join(TEST, "attendu.json"), encoding="utf-8")):
        assert tok.encode(a["texte"]).ids == a["jetons"], a["texte"]
