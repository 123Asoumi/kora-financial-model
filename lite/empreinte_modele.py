"""
Écrit web/modele.json : le manifeste que lisent les applis pour se mettre à jour (web/maj-modele.js).

    python lite/empreinte_modele.py      # après tout changement de web/kora_lite.json (l'entraînement le lance)

Le manifeste donne la version, le format, la taille et l'empreinte SHA-256 du modèle. Une appli
ne garde un modèle téléchargé que si son empreinte est exactement celle-ci.
tests/test_version_unique.py vérifie que le manifeste correspond bien au modèle.
"""
import hashlib
import json
import os

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORMAT_MODELE = 1  # le même que FORMAT_MODELE dans web/maj-modele.js


def ecrire_manifeste():
    chemin = os.path.join(RACINE, "web", "kora_lite.json")
    with open(chemin, "rb") as f:
        octets = f.read()
    modele = json.loads(octets)
    manifeste = {"nom": "KORA-lite", "version": modele["version"], "date": modele["date"], "format": FORMAT_MODELE,
                 "fichier": "kora_lite.json", "taille": len(octets), "sha256": hashlib.sha256(octets).hexdigest()}
    with open(os.path.join(RACINE, "web", "modele.json"), "w", encoding="utf-8") as f:
        json.dump(manifeste, f, ensure_ascii=False, indent=1)
        f.write("\n")
    return manifeste


if __name__ == "__main__":
    print(ecrire_manifeste())
