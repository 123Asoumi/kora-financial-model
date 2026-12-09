"""
Lot 2 : l'assistant gratuit (fiches de web/reponses.js) répond aux 30 questions types de
tests/questions_assistant.json avec la bonne fiche, sans aucun appel au serveur, et ne donne pas
une fiche au hasard à une question hors sujet. Le scénario est dans tests/assistant_hors_ligne.mjs.
"""
import os
import shutil
import subprocess

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_assistant_hors_ligne():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js absent")
    r = subprocess.run([node, os.path.join("tests", "assistant_hors_ligne.mjs")], capture_output=True, text=True,
                       cwd=RACINE, timeout=120)
    print(r.stdout)
    assert r.returncode == 0, r.stdout + r.stderr
