"""
Lot 3 : mises à jour du modèle (web/maj-modele.js) vérifiées par empreinte SHA-256, en Wi-Fi, au plus
une fois par semaine, avec retour automatique à l'ancien modèle. Le scénario : tests/maj_modele.mjs.
"""
import os
import shutil
import subprocess

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_maj_modele():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js absent")
    r = subprocess.run([node, os.path.join("tests", "maj_modele.mjs")], capture_output=True, text=True,
                       cwd=RACINE, timeout=120)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr
