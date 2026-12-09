"""Réduire le vocabulaire de l'élève (250 002 jetons → quelques dizaines de milliers).

Les plongements des 250 002 jetons de XLM-R pèsent 96 M de paramètres, bien plus que le reste
du modèle (21 M). On garde : les jetons spéciaux, tous les jetons vus dans nos textes, les
caractères latins seuls (pour ne jamais tomber sur <unk> avec un mot nouveau) et les jetons latins
les plus fréquents de XLM-R (ordre du score sentencepiece) jusqu'à GARDES.
"""
import copy
import json
import re

import torch

LATIN = re.compile(r"^[\u2581]?[\u0020-\u02FF\u0300-\u036F\u1E00-\u1EFF\u2000-\u206F\u20A0-\u20CF]+$")
GARDES = 30000


def reduire(tok_json, textes, tokenizer, gardes=GARDES):
    """Renvoie (nouveau tokenizer.json, liste des anciens id gardés, dans l'ordre des nouveaux id)."""
    t = copy.deepcopy(tok_json)
    vocab = t["model"]["vocab"]
    speciaux = [a["id"] for a in t["added_tokens"]]
    vus = set()
    for i in range(0, len(textes), 512):
        for ids in tokenizer(textes[i:i + 512], add_special_tokens=False)["input_ids"]:
            vus.update(ids)
    garde = set(speciaux) | vus
    garde |= {i for i, (p, _) in enumerate(vocab) if len(p.replace("▁", "")) <= 1 and LATIN.match(p)}
    latins = sorted((i for i, (p, _) in enumerate(vocab) if i not in garde and LATIN.match(p)), key=lambda i: -vocab[i][1])
    for i in latins:
        if not gardes or len(garde) >= gardes:
            break
        garde.add(i)
    anciens = sorted(i for i in garde if i < len(vocab))  # <mask> (250001) est hors du vocabulaire Unigram
    if 250001 in garde or any(a["id"] >= len(vocab) for a in t["added_tokens"]):
        anciens += sorted(a["id"] for a in t["added_tokens"] if a["id"] >= len(vocab))
    nouveau = {a: n for n, a in enumerate(anciens)}
    t["model"]["vocab"] = [vocab[a] for a in anciens if a < len(vocab)]
    t["model"]["unk_id"] = nouveau[t["model"]["unk_id"]]
    for a in t["added_tokens"]:
        a["id"] = nouveau[a["id"]]
    for s in t["post_processor"]["special_tokens"].values():
        s["ids"] = [nouveau[i] for i in s["ids"]]
    return t, anciens


def couper_plongements(modele, anciens):
    emb = modele.get_input_embeddings()
    neuf = torch.nn.Embedding(len(anciens), emb.weight.shape[1], padding_idx=None)
    neuf.weight.data = emb.weight.data[torch.tensor(anciens)].clone()
    modele.set_input_embeddings(neuf)
    modele.config.vocab_size = len(anciens)
    return modele


if __name__ == "__main__":
    print(json.dumps({"gardes": GARDES}))
