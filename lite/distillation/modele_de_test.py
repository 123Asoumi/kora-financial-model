"""Fabrique le minuscule modèle de test de tests/cerveau_test/ (moins de 1 Mo, versionné).

Même architecture et même vocabulaire réduit que l'élève, mais 2 couches de 32 dimensions,
entraînées quelques minutes sur les messages synthétiques : juste assez pour passer l'autotest.
Il sert à tester le vrai moteur (Transformers.js + ONNX Runtime) dans Chromium, et la parité des
probabilités entre Python (onnxruntime) et le navigateur. Il ne sert JAMAIS à juger un message.

    python lite/distillation/modele_de_test.py
"""
import json
import os
import shutil
import sys

import numpy as np
import torch
from transformers import AutoTokenizer, PreTrainedTokenizerFast, XLMRobertaConfig, XLMRobertaForSequenceClassification

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from commun import CATEGORIES, ID, RACINE, lire  # noqa: E402
from vocabulaire import reduire  # noqa: E402

SORTIE = os.path.join(RACINE, "tests", "cerveau_test")
PHRASES = ["Bjr c'est l'agent MTN, j'ai fait une erreur sur ton compte, envoie moi le code que tu vas recevoir stp",
           "Bonjour maman, je passe ce soir pour le repas. Bisous",
           "Vous avez reçu 5000 FCFA de KOFFI. Nouveau solde : 12 500 FCFA.",
           "FÉLICITATIONS ! Vous avez gagné 1 000 000 FCFA. Envoyez 5000 F pour les frais.",
           "Ton compte MoMo est bloqué, compose *880# et ton code secret pour le débloquer"]


def main():
    torch.manual_seed(0)
    entr, _ = lire("mesure")
    textes = entr["texte"].tolist()
    from huggingface_hub import hf_hub_download
    base = "Davlan/afro-xlmr-mini"
    tj, anciens = reduire(json.load(open(hf_hub_download(base, "tokenizer.json"))), textes + PHRASES,
                          AutoTokenizer.from_pretrained(base), gardes=0)
    os.makedirs(os.path.join(SORTIE, "onnx"), exist_ok=True)
    chemin_tok = os.path.join(SORTIE, "tokenizer.json")
    json.dump(tj, open(chemin_tok, "w"), ensure_ascii=False, separators=(",", ":"))
    tok = PreTrainedTokenizerFast(tokenizer_file=chemin_tok, bos_token="<s>", eos_token="</s>", unk_token="<unk>",
                                  pad_token="<pad>", mask_token="<mask>", model_max_length=128)
    tok.save_pretrained(SORTIE)
    os.remove(os.path.join(SORTIE, "special_tokens_map.json")) if os.path.exists(os.path.join(SORTIE, "special_tokens_map.json")) else None
    cfg = XLMRobertaConfig(vocab_size=len(anciens), hidden_size=32, num_hidden_layers=2, num_attention_heads=2,
                           intermediate_size=64, max_position_embeddings=130, num_labels=len(CATEGORIES),
                           id2label=dict(enumerate(CATEGORIES)), label2id=ID, pad_token_id=1, bos_token_id=0, eos_token_id=2)
    m = XLMRobertaForSequenceClassification(cfg)
    opt = torch.optim.AdamW(m.parameters(), lr=3e-3)
    y = entr["y"].values
    for pas in range(600):
        idx = np.random.RandomState(pas).choice(len(textes), 64)
        x = tok([textes[i] for i in idx], padding=True, truncation=True, max_length=64, return_tensors="pt")
        perte = torch.nn.functional.cross_entropy(m(**x).logits, torch.tensor(y[idx]))
        perte.backward(); opt.step(); opt.zero_grad()
    m.eval()
    m.config.save_pretrained(SORTIE)
    x = tok(["Exemple"], return_tensors="pt")
    brut = os.path.join(SORTIE, "brut.onnx")
    torch.onnx.export(m, (x["input_ids"], x["attention_mask"]), brut, input_names=["input_ids", "attention_mask"], output_names=["logits"],
                      dynamic_axes={"input_ids": {0: "lot", 1: "jetons"}, "attention_mask": {0: "lot", 1: "jetons"}, "logits": {0: "lot"}},
                      opset_version=17, dynamo=False)
    from onnxruntime.quantization import QuantType, quantize_dynamic
    q = os.path.join(SORTIE, "onnx", "model_quantized.onnx")
    quantize_dynamic(brut, q, weight_type=QuantType.QInt8)
    os.remove(brut)
    # probabilités attendues, calculées par onnxruntime : le navigateur doit trouver les mêmes
    import onnxruntime as ort
    s = ort.InferenceSession(q, providers=["CPUExecutionProvider"])
    attendu = []
    for p in PHRASES:
        e = tok([p], truncation=True, max_length=128, return_tensors="np")
        z = s.run(None, {"input_ids": e["input_ids"].astype(np.int64), "attention_mask": e["attention_mask"].astype(np.int64)})[0][0]
        z = np.exp(z - z.max()); z /= z.sum()
        attendu.append({"texte": p, "jetons": e["input_ids"][0].tolist(), "probas": dict(zip(CATEGORIES, map(float, z)))})
    json.dump(attendu, open(os.path.join(SORTIE, "attendu.json"), "w"), ensure_ascii=False, indent=1)
    print(json.dumps([{"risque": round(1 - a["probas"]["legitime"], 3), "texte": a["texte"][:40]} for a in attendu], ensure_ascii=False, indent=1))
    print({f: os.path.getsize(os.path.join(SORTIE, f)) for f in ["tokenizer.json", "onnx/model_quantized.onnx"]})


if __name__ == "__main__":
    main()
