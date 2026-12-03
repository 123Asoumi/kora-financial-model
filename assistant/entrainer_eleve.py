"""
L'ÉLÈVE apprend à discuter comme KORA, à partir des conversations écrites par le professeur.

Méthode : LoRA (on n'entraîne qu'une petite couche ajoutée, quelques Mo, le modèle de base ne bouge pas) sur
les réponses de KORA uniquement (les messages de l'utilisateur servent de contexte, pas de cible).

Élève par défaut : nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16 (8B dont 4B actifs, français, OpenMDW-1.1),
conçu pour les assistants rapides. Il faut un GPU (≥ 24 Go : L4, A10G, L40S, A100 ; ou T4 avec --4bits).

    pip install "transformers>=4.57" "trl>=0.24" peft datasets accelerate   # + bitsandbytes pour --4bits
    python assistant/entrainer_eleve.py --donnees data/assistant/dialogues.jsonl --sortie modeles/kora-eleve
    python assistant/entrainer_eleve.py --eleve Qwen/Qwen3-4B-Instruct-2507 ...   # l'assistant actuel du Space
"""
import argparse
import json
import os
import random

import torch
from datasets import Dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer
from trl import SFTConfig, SFTTrainer


def charger(chemin, part_test, graine):
    lignes = [json.loads(l) for l in open(chemin, encoding="utf-8") if l.strip()]
    random.Random(graine).shuffle(lignes)
    n_test = max(1, int(len(lignes) * part_test))
    garder = lambda ls: [{"messages": l["messages"]} for l in ls]  # noqa: E731
    return Dataset.from_list(garder(lignes[n_test:])), Dataset.from_list(garder(lignes[:n_test])), lignes[:n_test]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--eleve", default="nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16")
    ap.add_argument("--donnees", default="data/assistant/dialogues.jsonl")
    ap.add_argument("--sortie", default="modeles/kora-eleve")
    ap.add_argument("--epoques", type=float, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--rang", type=int, default=16)
    ap.add_argument("--lot", type=int, default=4)
    ap.add_argument("--accumulation", type=int, default=4)
    ap.add_argument("--longueur", type=int, default=2048)
    ap.add_argument("--part_test", type=float, default=0.05)
    ap.add_argument("--pas_max", type=int, default=-1, help="pour un essai rapide")
    ap.add_argument("--4bits", dest="quatre_bits", action="store_true", help="QLoRA, pour les petits GPU (T4)")
    ap.add_argument("--fusionner", action="store_true", help="enregistrer aussi le modèle complet fusionné")
    ap.add_argument("--publier", default="", help="dépôt Hugging Face où publier (ex. Augustino-80/kora-eleve)")
    a = ap.parse_args()

    train, test, test_brut = charger(a.donnees, a.part_test, 0)
    print(f"{len(train)} conversations d'entraînement, {len(test)} de test · élève : {a.eleve}", flush=True)
    gpu = torch.cuda.is_available()
    bf16 = gpu and torch.cuda.is_bf16_supported()
    options = {"torch_dtype": torch.bfloat16 if bf16 else (torch.float16 if gpu else torch.float32)}
    if a.quatre_bits:
        from transformers import BitsAndBytesConfig
        options["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                                                            bnb_4bit_compute_dtype=options["torch_dtype"])
    if gpu:
        options["device_map"] = "auto"
    tok = AutoTokenizer.from_pretrained(a.eleve)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    modele = AutoModelForCausalLM.from_pretrained(a.eleve, **options)

    cfg = SFTConfig(
        output_dir=a.sortie, num_train_epochs=a.epoques, max_steps=a.pas_max, learning_rate=a.lr,
        per_device_train_batch_size=a.lot, gradient_accumulation_steps=a.accumulation, lr_scheduler_type="cosine",
        warmup_steps=0.05,  # une fraction = part des pas (transformers ≥ 5)
        logging_steps=10, eval_strategy="epoch" if a.pas_max < 0 else "no", save_strategy="no",
        bf16=bf16, fp16=gpu and not bf16, max_length=a.longueur,
        gradient_checkpointing=gpu, report_to=[], seed=0,
    )
    lora = LoraConfig(r=a.rang, lora_alpha=2 * a.rang, lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM")
    try:  # n'apprendre que les réponses de KORA, si le modèle de discussion de l'élève sait les repérer
        cfg.assistant_only_loss = True
        entraineur = SFTTrainer(model=modele, args=cfg, train_dataset=train, eval_dataset=test, processing_class=tok, peft_config=lora)
    except Exception as e:  # noqa: BLE001
        print(f"apprentissage sur toute la conversation ({type(e).__name__} : {str(e)[:120]})", flush=True)
        cfg.assistant_only_loss = False
        entraineur = SFTTrainer(model=modele, args=cfg, train_dataset=train, eval_dataset=test, processing_class=tok, peft_config=lora)
    entraineur.train()
    if a.pas_max < 0:
        print("perte sur le test :", entraineur.evaluate(), flush=True)
    os.makedirs(a.sortie, exist_ok=True)
    entraineur.model.save_pretrained(a.sortie)
    tok.save_pretrained(a.sortie)
    with open(os.path.join(a.sortie, "conversations_de_test.jsonl"), "w", encoding="utf-8") as f:
        for l in test_brut:
            f.write(json.dumps(l, ensure_ascii=False) + "\n")
    if a.fusionner:
        entraineur.model.merge_and_unload().save_pretrained(os.path.join(a.sortie, "fusionne"))
        tok.save_pretrained(os.path.join(a.sortie, "fusionne"))
    if a.publier:
        entraineur.model.push_to_hub(a.publier, private=True)
        tok.push_to_hub(a.publier, private=True)
    print("→", a.sortie, flush=True)


if __name__ == "__main__":
    main()
