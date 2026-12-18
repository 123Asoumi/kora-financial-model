"""KORA — service du Space Hugging Face (ZeroGPU, gratuit).

Deux routes, utilisées par l'application KORA (https://kora-0-01.vercel.app) :

- /traduire (texte, sens) : fon ⇄ français, une phrase par ligne. Sur PROCESSEUR : aucun quota GPU,
    le service reste disponible même quand le GPU gratuit (ZeroGPU) est saturé. Cache des phrases
    déjà traduites (les phrases de KORA reviennent pour tous les utilisateurs). Mesuré sur 4 cœurs :
    environ 4 s pour une phrase fon → français.
    français → fon : nellaw/nllb-fongbe-french-translation (affiné uniquement dans ce sens)
    fon → français : facebook/nllb-200-distilled-1.3B (le modèle de nellaw ne sait pas faire ce sens)
- /parler (texte fon) : la voix de KORA en fon (facebook/mms-tts-fon), sur processeur.
- /parler_fr (texte) : une voix française de secours (facebook/mms-tts-fra), sur processeur, pour les
    téléphones qui n'ont pas de voix française installée.
- /ecouter (vocal) : un vocal en fon devient du texte fon et sa traduction française
    (Professor/mms-300m-fongbe, sur processeur ; mesuré à 54 % d'erreurs par mot sur J'aime Ma Langue).
- /transcrire_appel (enregistrement, langue) : un appel suivi par KORA (haut-parleur, micro du téléphone)
    devient du texte. Français : openai/whisper-small ; fon : Professor/mms-300m-fongbe puis traduction.
    Sur processeur ; mesuré à environ 2 fois plus vite que la durée de l'appel. 4 minutes au plus.
- /discuter (question, contexte, historique) : l'assistant de KORA répond aux questions de
    l'utilisateur (Qwen3-4B-Instruct, Apache 2.0). Le verdict « arnaque ou pas » vient toujours
    du modèle KORA-lite, sur le téléphone : l'assistant l'explique, il ne le remplace pas.
- /discuter_modele (modele, question, contexte, historique, longue) : l'offre GT5 (« l'opérateur de l'IA ») :
    un assistant général (cours, exposés, mails, code) avec le grand modèle choisi dans la barre de saisie : Claude Fable 5.2 et Claude Opus 5.5
    (Anthropic), Gemini 4 Argon (Google), GPT-6.3 Astra (OpenAI). Les clés restent sur le serveur,
    dans les secrets du Space : ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY. Un modèle sans clé,
    ou en panne, renvoie "" : l'application le dit simplement. Fermé tant que GT5_ACTIF=1 n'est pas réglé.
- /resumer (historique) : résume une conversation de 20 messages (règle 2 de la grille des pass).
"""
import json
import os
import re
import time
import unicodedata
from collections import OrderedDict

import gradio as gr
import spaces
import torch
import librosa
from transformers import AutoModelForCausalLM, AutoModelForSeq2SeqLM, AutoTokenizer, VitsModel, pipeline

# L'assistant (Qwen) : sur ZeroGPU, on le place sur « cuda » dès le chargement ; la plateforme le met
# réellement sur le GPU au moment de chaque appel décoré par @spaces.GPU.
APPAREIL = "cuda" if torch.cuda.is_available() else "cpu"
PRECISION = torch.bfloat16 if APPAREIL == "cuda" else torch.float32

# Les traducteurs : toujours sur PROCESSEUR (pas de @spaces.GPU, donc pas de quota).
QUANTIFIER = os.environ.get("KORA_QUANTIFIER", "0") == "1"   # int8 dynamique : plus rapide, qualité non encore vérifiée
FAISCEAUX = int(os.environ.get("KORA_FAISCEAUX", "2"))       # recherche en faisceau : 1 = le plus rapide
torch.set_num_threads(max(1, os.cpu_count() or 1))


def charger_traducteur(noms, langue_source):
    for nom in noms:
        try:
            tok = AutoTokenizer.from_pretrained(nom, src_lang=langue_source)  # sens fixe : rien à changer ensuite
            modele = AutoModelForSeq2SeqLM.from_pretrained(nom, torch_dtype=torch.float32).eval()  # processeur
            if QUANTIFIER:
                modele = torch.quantization.quantize_dynamic(modele, {torch.nn.Linear}, dtype=torch.qint8)
            print("Chargé sur processeur :", nom, "(int8)" if QUANTIFIER else "(fp32)")
            return nom, tok, modele
        except Exception as e:  # noqa: BLE001
            print("Indisponible :", nom, e)
    raise RuntimeError(f"Aucun traducteur disponible parmi {noms}")


NOM_VERS_FON, TOK_VERS_FON, MODELE_VERS_FON = charger_traducteur(
    ["nellaw/nllb-fongbe-french-translation", "facebook/nllb-200-distilled-600M"], "fra_Latn")
NOM_VERS_FR, TOK_VERS_FR, MODELE_VERS_FR = charger_traducteur(
    ["facebook/nllb-200-distilled-1.3B", "facebook/nllb-200-distilled-600M"], "fon_Latn")

# La voix et l'oreille fon : petites, sur processeur (pas de quota GPU)
VOIX_TOK = AutoTokenizer.from_pretrained("facebook/mms-tts-fon")
VOIX = VitsModel.from_pretrained("facebook/mms-tts-fon").eval()
VOIX_FR_TOK = AutoTokenizer.from_pretrained("facebook/mms-tts-fra")
VOIX_FR = VitsModel.from_pretrained("facebook/mms-tts-fra").eval()
OREILLE = pipeline("automatic-speech-recognition", model="Professor/mms-300m-fongbe", device=-1, chunk_length_s=20)
# l'oreille française, pour les appels (processeur)
NOM_WHISPER = os.environ.get("KORA_WHISPER", "openai/whisper-small")
OREILLE_FR = pipeline("automatic-speech-recognition", model=NOM_WHISPER, device=-1, chunk_length_s=30)
print("Chargés sur processeur : facebook/mms-tts-fon, Professor/mms-300m-fongbe")

NOM_ASSISTANT = "Qwen/Qwen3-4B-Instruct-2507"
TOK_ASSISTANT = AutoTokenizer.from_pretrained(NOM_ASSISTANT)
ASSISTANT = AutoModelForCausalLM.from_pretrained(NOM_ASSISTANT, torch_dtype=PRECISION).to(APPAREIL).eval()


def _propre(t):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(t))).strip()


# ---------------------------------------------------------------- traduction (processeur)
CACHE = OrderedDict()  # (sens, phrase) → traduction ; les phrases de KORA reviennent pour tout le monde
TAILLE_CACHE = 5000


def _traduire_lot(lignes, vers_fon):
    """Traduit sur processeur, sans GPU : n'entame jamais le quota ZeroGPU."""
    tok, modele, cible = ((TOK_VERS_FON, MODELE_VERS_FON, "fon_Latn") if vers_fon
                          else (TOK_VERS_FR, MODELE_VERS_FR, "fra_Latn"))
    enc = tok(lignes, return_tensors="pt", padding=True, truncation=True, max_length=200)
    with torch.inference_mode():
        sortie = modele.generate(**enc, forced_bos_token_id=tok.convert_tokens_to_ids(cible),
                                 max_new_tokens=128, num_beams=FAISCEAUX)
    return tok.batch_decode(sortie, skip_special_tokens=True)


def traduire(texte, sens="fon→français"):
    """Traduit chaque ligne du texte, dans le sens demandé (les lignes déjà vues viennent du cache)."""
    vers_fon = not sens.startswith("fon")
    lignes = [_propre(ligne) for ligne in str(texte or "").split("\n")]
    manquantes = list(dict.fromkeys(l for l in lignes if l and (vers_fon, l) not in CACHE))
    if manquantes:
        debut = time.time()
        for ligne, trad in zip(manquantes, _traduire_lot(manquantes, vers_fon)):
            CACHE[(vers_fon, ligne)] = trad
            if len(CACHE) > TAILLE_CACHE:
                CACHE.popitem(last=False)
        print(f"traduit {len(manquantes)} ligne(s) {'fr→fon' if vers_fon else 'fon→fr'} en {time.time() - debut:.1f} s")
    return "\n".join(CACHE.get((vers_fon, l), "") if l else "" for l in lignes)


# ---------------------------------------------------------------- voix et oreille fon (processeur)
CACHE_VOIX = OrderedDict()  # les phrases de KORA reviennent : leur voix est gardée en mémoire


def parler(texte_fon):
    """Texte fon -> voix (taux d'échantillonnage, signal), pour que KORA parle fon."""
    texte_fon = _propre(texte_fon).lower()[:600]  # le modèle ignore les majuscules (« Nú » perdait son N)
    if not texte_fon:
        return None
    if texte_fon not in CACHE_VOIX:
        enc = VOIX_TOK(texte_fon, return_tensors="pt")
        with torch.inference_mode():
            signal = VOIX(**enc).waveform[0].numpy()
        CACHE_VOIX[texte_fon] = (VOIX.config.sampling_rate, signal)
        if len(CACHE_VOIX) > 500:
            CACHE_VOIX.popitem(last=False)
    return CACHE_VOIX[texte_fon]


def parler_fr(texte):
    """Texte français -> voix (taux d'échantillonnage, signal) : la voix de secours de KORA en français."""
    texte = _propre(texte).lower()[:600]  # comme la voix fon, ce modèle n'a pas de majuscules
    if not texte:
        return None
    cle = ("fr", texte)
    if cle not in CACHE_VOIX:
        enc = VOIX_FR_TOK(texte, return_tensors="pt")
        with torch.inference_mode():
            signal = VOIX_FR(**enc).waveform[0].numpy()
        CACHE_VOIX[cle] = (VOIX_FR.config.sampling_rate, signal)
        if len(CACHE_VOIX) > 500:
            CACHE_VOIX.popitem(last=False)
    return CACHE_VOIX[cle]


def ecouter(audio):
    """Vocal en fon (fichier) -> (texte fon, traduction française)."""
    if not audio:
        return "", ""
    son, _ = librosa.load(audio, sr=16000, mono=True)
    son = son[: 16000 * 60]  # une minute au plus
    fon = _propre(OREILLE({"raw": son, "sampling_rate": 16000})["text"]).replace("ε", "ɛ")
    return fon, (traduire(fon, "fon→français") if fon else "")


def transcrire_appel(audio, langue):
    """Enregistrement d'un appel -> (texte dans la langue de l'appel, texte en français, durée en s)."""
    if not audio:
        return "", "", 0
    debut = time.time()
    son, _ = librosa.load(audio, sr=16000, mono=True)
    duree = len(son) / 16000
    son = son[: 16000 * 240]  # 4 minutes au plus
    if langue == "fon":
        fon = _propre(OREILLE({"raw": son, "sampling_rate": 16000})["text"]).replace("ε", "ɛ")
        fr = traduire(fon, "fon→français") if fon else ""
        texte = fon
    else:
        r = OREILLE_FR({"raw": son, "sampling_rate": 16000}, generate_kwargs={"language": "french", "task": "transcribe"})
        texte = fr = _propre(r["text"])
    print(f"appel {langue} de {duree:.0f} s transcrit en {time.time() - debut:.1f} s")
    return texte, fr, round(duree)


# ---------------------------------------------------------------- discussion
CONSIGNES = """Tu es KORA, l'assistant anti-arnaque Mobile Money au Bénin (MTN MoMo, Moov Money, Celtiis Cash).
Tu parles à des personnes qui ne sont pas expertes : tutoiement, phrases courtes, mots simples, en français.
Règles :
- Réponds en 4 phrases au maximum.
- Le verdict sur le message vient du modèle KORA (dans le contexte ci-dessous). Ne le contredis pas et ne l'invente pas. Si tu n'es pas sûr, dis-le.
- Ne demande jamais de code secret, de code PIN ni de mot de passe. Rappelle qu'aucun agent n'en demande.
- N'invente aucun numéro de téléphone, aucun lien, aucun chiffre. Pour joindre l'opérateur : le numéro officiel, écrit sur son site ou sur la puce.
- Si la personne a déjà payé ou donné un code : appeler tout de suite le service client officiel pour bloquer, changer son code secret, porter plainte (commissariat ou police chargée de la cybercriminalité), prévenir ses proches.
- Si la question n'a rien à voir avec l'argent mobile, la sécurité ou les arnaques, dis gentiment que tu aides seulement pour ça."""


@spaces.GPU(duration=30)
def _generer_reponse(messages):
    texte = TOK_ASSISTANT.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    enc = TOK_ASSISTANT(texte, return_tensors="pt").to(ASSISTANT.device)
    with torch.no_grad():
        sortie = ASSISTANT.generate(**enc, max_new_tokens=220, do_sample=True, temperature=0.4, top_p=0.9,
                                    repetition_penalty=1.05)
    return TOK_ASSISTANT.decode(sortie[0, enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()


def discuter(question, contexte="", historique="[]"):
    """Répond à une question de l'utilisateur. historique : JSON [{"role": "user"|"assistant", "content": "…"}]."""
    question = _propre(question)
    if not question:
        return ""
    try:
        passe = json.loads(historique or "[]")
    except (TypeError, ValueError):
        passe = []
    passe = [{"role": m["role"], "content": str(m["content"])[:800]} for m in passe
             if isinstance(m, dict) and m.get("role") in ("user", "assistant") and m.get("content")][-8:]
    systeme = CONSIGNES
    if _propre(contexte):
        systeme += "\n\nContexte (message analysé par le modèle KORA) :\n" + str(contexte)[:1500]
    messages = [{"role": "system", "content": systeme}, *passe, {"role": "user", "content": question[:800]}]
    return _generer_reponse(messages)


# ---------------------------------------------------------------- forfaits IA de GT5 (grands modèles au choix)
# Identifiants exacts des API (vérifiés le 15/12/2026). Aucun GPU : de simples appels réseau.
# Offre GT5 : Pass Pro = Claude Opus 5.5, Gemini 4 Argon ; Pass Premium = Claude Fable 5.2, GPT-6.3 Astra ;
# débit réduit gratuit = Claude Haiku 5.5. Ce sont des assistants généraux (cours, exposés, mails, code).
#
# Les quatre règles de la grille (« Vérification des pass Pro et Premium », 14/12/2026), qui donnent
# 37 à 45 % de marge après Chariow :
#   1. réponse plafonnée, réflexion comprise : 800 jetons sur Opus 5.5, 500 sur les autres ;
#      une « réponse longue » double le plafond (et compte pour 2 messages dans l'appli) ;
#   2. 20 messages au plus par conversation : l'appli fait résumer l'échange (/resumer) et repart du résumé ;
#   3. cache des consignes et de l'historique ;
#   4. réflexion au minimum (effort « low ») sur les modèles Claude, dont la réflexion ne se coupe pas.
#
# SÉCURITÉ : tant que les pass sont une maquette dans le téléphone, le serveur ne peut pas vérifier qu'un
# pass a été payé. Ces routes ne répondent donc que si GT5_ACTIF=1 est réglé dans les variables du Space
# (sinon n'importe qui pourrait dépenser les clés d'API). Ces routes ne servent qu'à la MAQUETTE : avec les vrais
# pass, l'app passe par la fonction Supabase « discuter » (supabase/functions/discuter), qui appelle directement
# les API et décompte à côté des compteurs. Elles pourront être retirées une fois Supabase en service.
MODELES_EXTERNES = {
    "claude-opus-5-5": "anthropic",
    "gemini-4-argon": "google",
    "claude-fable-5-2": "anthropic",
    "gpt-6.3-astra": "openai",
    "claude-haiku-5-5": "anthropic",  # débit réduit
}
PLAFOND_JETONS = {"claude-opus-5-5": 800, "gemini-4-argon": 500, "claude-fable-5-2": 500, "gpt-6.3-astra": 500,
                  "claude-haiku-5-5": 500}
# environ 1 mot visible pour 2 jetons (la réflexion prend le reste) : 400 mots sur Opus 5.5, 250 sur les autres
MOTS = {m: j // 2 for m, j in PLAFOND_JETONS.items()}
GT5_ACTIF = os.environ.get("GT5_ACTIF", "0") == "1"
CONSIGNES_GT5 = """Tu es un assistant d'intelligence artificielle proposé par GT5 (GPUteam5), « l'opérateur de l'IA »,
dans l'application KORA, au Bénin. Tu aides pour tout : cours, exposés, mails, code, questions de la vie de tous les jours.
- Réponds dans la langue de la personne (en général le français), avec des mots simples et clairs.
- Ta réponse est limitée : environ {mots} mots au plus. Va à l'essentiel et termine toujours tes phrases.
- Si la question touche à l'argent mobile ou à un message suspect : ne demande jamais de code secret ni de code PIN,
  rappelle qu'aucun agent n'en demande, et conseille d'appeler le service client officiel de l'opérateur.
- N'invente aucun numéro de téléphone ni aucun lien."""
CONSIGNES_RESUME = """Résume cette conversation entre une personne et un assistant, en français, en 150 mots au plus :
le sujet, ce qui a été demandé, les réponses importantes et ce qui reste à faire. Pas de phrase d'introduction."""
CLES = {"anthropic": "ANTHROPIC_API_KEY", "google": "GEMINI_API_KEY", "openai": "OPENAI_API_KEY"}
_clients = {}


def _client(fournisseur):
    """Le client de l'API, créé au premier appel ; None si la clé n'est pas dans les secrets du Space."""
    if fournisseur in _clients:
        return _clients[fournisseur]
    if not os.environ.get(CLES[fournisseur]):
        return None
    if fournisseur == "anthropic":
        import anthropic
        c = anthropic.Anthropic(timeout=50.0)
    elif fournisseur == "google":
        from google import genai
        c = genai.Client(api_key=os.environ[CLES["google"]])
    else:
        from openai import OpenAI
        c = OpenAI(timeout=50.0)
    _clients[fournisseur] = c
    return c


def _repondre_anthropic(client, modele, systeme, messages, plafond):
    options = {}
    if modele != "claude-haiku-5-5":
        # si le modèle refuse, l'API relance la même demande sur un modèle de secours (fallbacks "default")
        options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    reponse = client.beta.messages.create(
        model=modele,
        max_tokens=plafond,                    # règle 1 : réflexion comprise
        system=systeme,
        messages=messages,
        output_config={"effort": "low"},       # règle 4
        cache_control={"type": "ephemeral"},   # règle 3 : consignes et historique relus au prix du cache
        **options,
    )
    if reponse.stop_reason == "refusal":
        return ""
    texte = "".join(b.text for b in reponse.content if b.type == "text").strip()
    if reponse.stop_reason == "max_tokens" and texte:
        texte += " […]"  # coupée par le plafond : on le montre au lieu de le cacher
    return texte


def _repondre_google(client, modele, systeme, messages, plafond):
    # règle 3 : Gemini met en cache tout seul les débuts de demande qui se répètent (cache implicite)
    from google.genai import types
    contenus = [types.Content(role="user" if m["role"] == "user" else "model", parts=[types.Part(text=m["content"])])
                for m in messages]
    reponse = client.models.generate_content(
        model=modele, contents=contenus,
        config=types.GenerateContentConfig(system_instruction=systeme, max_output_tokens=plafond))
    return (reponse.text or "").strip()


def _repondre_openai(client, modele, systeme, messages, plafond):
    # règle 3 : OpenAI met en cache tout seul les débuts de demande qui se répètent
    reponse = client.responses.create(model=modele, instructions=systeme, input=messages, max_output_tokens=plafond)
    return (reponse.output_text or "").strip()


REPONDRE = {"anthropic": _repondre_anthropic, "google": _repondre_google, "openai": _repondre_openai}


def _historique(historique, longueur=800):
    try:
        passe = json.loads(historique or "[]")
    except (TypeError, ValueError):
        passe = []
    passe = [{"role": m["role"], "content": str(m["content"])[:longueur]} for m in passe
             if isinstance(m, dict) and m.get("role") in ("user", "assistant") and m.get("content")][-40:]
    while passe and passe[0]["role"] != "user":  # l'historique doit commencer par la personne
        passe.pop(0)
    return passe


def discuter_modele(modele, question, contexte="", historique="[]", longue=False):
    """Une demande au grand modèle choisi. "" si l'offre est fermée, le modèle pas branché, ou en panne."""
    fournisseur = MODELES_EXTERNES.get(str(modele))
    question = _propre(question)
    if not GT5_ACTIF or not fournisseur or not question:
        return ""
    client = _client(fournisseur)
    if client is None:
        print(f"KORA : {modele} demandé, mais {CLES[fournisseur]} n'est pas dans les secrets du Space")
        return ""
    plafond = PLAFOND_JETONS[modele] * (2 if longue else 1)
    systeme = CONSIGNES_GT5.format(mots=MOTS[modele] * (2 if longue else 1))
    if _propre(contexte):
        systeme += ("\n\nContexte : le modèle anti-arnaque KORA.lite a analysé ce message plus tôt dans la discussion. "
                    "Son verdict fait foi, ne le contredis pas :\n" + str(contexte)[:1500])
    # règle 2 : l'appli repart d'un résumé au-delà de 20 messages ; on garde 40 tours au plus par sécurité
    messages = [*_historique(historique, 2000), {"role": "user", "content": question[:4000]}]
    try:
        return REPONDRE[fournisseur](client, modele, systeme, messages, plafond)[:8000]
    except Exception as e:  # panne, quota, clé refusée : l'appli le dit simplement
        print(f"KORA : {modele} a échoué : {type(e).__name__}: {str(e)[:200]}")
        return ""


def resumer(historique="[]"):
    """Règle 2 : résume une conversation de 20 messages, avec le modèle léger (le moins cher). Non décompté."""
    client = _client("anthropic")
    passe = _historique(historique, 2000)
    if not GT5_ACTIF or client is None or not passe:
        return ""
    texte = "\n".join(f"{'Personne' if m['role'] == 'user' else 'Assistant'} : {m['content']}" for m in passe)
    try:
        return _repondre_anthropic(client, "claude-haiku-5-5", CONSIGNES_RESUME,
                                   [{"role": "user", "content": texte[:30000]}], 600)
    except Exception as e:
        print(f"KORA : résumé impossible : {type(e).__name__}: {str(e)[:200]}")
        return ""


# ---------------------------------------------------------------- interface
with gr.Blocks(title="KORA — service fon et discussion") as demo:
    gr.Markdown(f"# 🪕 KORA — service fon et discussion\n"
                f"Français → fon : `{NOM_VERS_FON}` · fon → français : `{NOM_VERS_FR}` (sur processeur, sans quota) · "
                f"assistant : `{NOM_ASSISTANT}` (GPU).")
    with gr.Tab("Traduire"):
        t = gr.Textbox(label="Texte (une phrase par ligne)", lines=3)
        s = gr.Radio(["fon→français", "français→fon"], value="fon→français", label="Sens")
        o = gr.Textbox(label="Traduction", lines=3)
        gr.Button("Traduire", variant="primary").click(traduire, [t, s], o, api_name="traduire", concurrency_limit=2)
    with gr.Tab("Parler fon"):
        tp = gr.Textbox(label="Texte en fon", lines=2)
        ap = gr.Audio(label="Voix de KORA")
        gr.Button("Dire en fon", variant="primary").click(parler, tp, ap, api_name="parler", concurrency_limit=2)
    with gr.Tab("Parler français"):
        tpf = gr.Textbox(label="Texte en français", lines=2)
        apf = gr.Audio(label="Voix de secours de KORA")
        gr.Button("Dire en français", variant="primary").click(parler_fr, tpf, apf, api_name="parler_fr", concurrency_limit=2)
    with gr.Tab("Écouter fon"):
        ae = gr.Audio(type="filepath", sources=["microphone", "upload"], label="Vocal en fon")
        fe, fr_e = gr.Textbox(label="Transcription fon"), gr.Textbox(label="Traduction française")
        gr.Button("Transcrire et traduire", variant="primary").click(ecouter, ae, [fe, fr_e], api_name="ecouter", concurrency_limit=2)
    with gr.Tab("Appel"):
        aa = gr.Audio(type="filepath", sources=["microphone", "upload"], label="Enregistrement de l'appel")
        la = gr.Radio(["fr", "fon"], value="fr", label="Langue de l'appel")
        ta, tfr, da = gr.Textbox(label="Transcription"), gr.Textbox(label="En français"), gr.Number(label="Durée (s)")
        gr.Button("Transcrire l'appel", variant="primary").click(transcrire_appel, [aa, la], [ta, tfr, da], api_name="transcrire_appel", concurrency_limit=2)
    with gr.Tab("Discuter"):
        q = gr.Textbox(label="Question", lines=2)
        c = gr.Textbox(label="Contexte (verdict de KORA)", lines=3)
        h = gr.Textbox(label="Historique (JSON)", value="[]")
        r = gr.Textbox(label="Réponse de KORA", lines=4)
        gr.Button("Demander à KORA", variant="primary").click(discuter, [q, c, h], r, api_name="discuter")
    with gr.Tab("Grands modèles"):
        mm = gr.Dropdown(list(MODELES_EXTERNES), value="claude-opus-5-5", label="Modèle")
        qm = gr.Textbox(label="Question", lines=2)
        cm = gr.Textbox(label="Contexte (verdict de KORA)", lines=3)
        hm = gr.Textbox(label="Historique (JSON)", value="[]")
        lm = gr.Checkbox(label="Réponse longue (compte pour 2 messages)", value=False)
        rm = gr.Textbox(label="Réponse", lines=4)
        gr.Button("Demander", variant="primary").click(discuter_modele, [mm, qm, cm, hm, lm], rm, api_name="discuter_modele", concurrency_limit=4)
        hr = gr.Textbox(label="Conversation à résumer (JSON)", value="[]")
        rr = gr.Textbox(label="Résumé", lines=4)
        gr.Button("Résumer").click(resumer, hr, rr, api_name="resumer", concurrency_limit=4)

demo.queue(max_size=16).launch()
