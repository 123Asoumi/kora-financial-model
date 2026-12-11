"""
Lot 5 : voix et oreille.
- Suivre un appel en français sans serveur : le module (tests/appel_natif.mjs, faux plugin) et le
  parcours complet dans une « appli Android » simulée, sans réseau (tests/appel_android.mjs, Playwright).
- Réponses en fon sans serveur : web/fon.json contient toutes les phrases fixes de KORA, prêtes à être
  traduites par des personnes (outils/phrases_fon.mjs --verifier).
"""
import os
import shutil
import subprocess

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def node(*args, playwright=False, timeout=300):
    exe = shutil.which("node")
    if not exe:
        pytest.skip("Node.js absent")
    if playwright and subprocess.run([exe, "-e", "require('playwright')"], capture_output=True, cwd=RACINE).returncode:
        pytest.skip("Playwright absent (npm install -g playwright)")
    r = subprocess.run([exe, *args], capture_output=True, text=True, cwd=RACINE, timeout=timeout)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr


def test_appel_natif():
    node(os.path.join("tests", "appel_natif.mjs"))


def test_appel_android_sans_reseau():
    node(os.path.join("tests", "appel_android.mjs"), playwright=True)


def test_fon_json_complet():
    node(os.path.join("outils", "phrases_fon.mjs"), "--verifier")


def test_mise_a_jour_appli_sans_blocage():
    """Mise à jour de l'appli Android : téléchargement repris tout seul, installation sans rien demander
    quand Android le permet, bouton jamais caché par la mascotte, aucun « Réessaie » (tests/maj_appli.mjs)."""
    node(os.path.join("tests", "maj_appli.mjs"), playwright=True)


def test_connexion_et_modele_non_conversationnel():
    """Connexion réelle (sonde, pas seulement navigator.onLine) affichée, et carte « modèle non conversationnel »."""
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js absent")
    if subprocess.run([node, "-e", "require('playwright')"], capture_output=True, cwd=RACINE).returncode:
        pytest.skip("Playwright absent (npm install -g playwright)")
    r = subprocess.run([node, os.path.join("tests", "connexion_non_conv.mjs")], capture_output=True, text=True,
                       cwd=RACINE, timeout=600)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr
