"""
Mode avion : KORA donne verdict, raisons et conseil sans aucun réseau (texte collé et capture d'écran).

Le scénario est dans tests/mode_avion.mjs (Playwright + Chromium). Il est sauté, avec la raison,
si Node.js ou Playwright manquent sur la machine :

    npm install -g playwright && npx playwright install chromium
    python -m pytest tests/
"""
import os
import shutil
import subprocess

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_mode_avion():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js absent")
    verif = subprocess.run([node, "-e", "require('playwright')"], capture_output=True, cwd=RACINE)
    if verif.returncode:
        pytest.skip("Playwright absent (npm install -g playwright)")
    r = subprocess.run([node, os.path.join("tests", "mode_avion.mjs")], capture_output=True, text=True,
                       cwd=RACINE, timeout=600)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr
