// Réglages de l'application KORA.
// SPACE_FON : le Space Hugging Face qui traduit le fon (dossier space/ du dépôt).
// Laisse vide ("") pour désactiver le fon.
export const SPACE_FON = "Augustino-80/kora-fon"
// ASSISTANT_EN_LIGNE : l'assistant libre (Qwen3-4B, sur le GPU du Space, route /discuter), seulement pour
// les questions qu'aucune fiche de web/reponses.js ne couvre. Jamais nécessaire pour le verdict.
// false = version gratuite : toutes les questions reçoivent une fiche ou les règles d'or, sans aucun appel au serveur.
// Désactivé pour la production tant que l'hébergement payant n'est pas assuré : remettre true pour le ramener.
export const ASSISTANT_EN_LIGNE = false
// MODELE_EN_LIGNE : où chercher un modèle KORA-lite plus récent (web/modele.json et web/kora_lite.json
// de la branche main). Au plus une fois par semaine, en Wi-Fi, vérifié par SHA-256. "" = jamais.
export const MODELE_EN_LIGNE = "https://raw.githubusercontent.com/123Asoumi/kora-financial-model/main/web/"
// CERVEAU_FORT_EN_LIGNE : où télécharger le cerveau renforcé (lot 4 : l'élève distillé d'AfroXLMR, ONNX int8,
// plusieurs dizaines de Mo, avec son moteur Transformers.js). Proposé seulement si son manifeste dit qu'il bat
// KORA-lite sur les vrais messages ("adopte": true), téléchargé seulement avec l'accord de l'utilisateur et en Wi-Fi.
// "" = jamais proposé : KORA-lite seul.
export const CERVEAU_FORT_EN_LIGNE = ""
// MODELES_EXTERNES_EN_LIGNE : les grands modèles au choix dans la barre de saisie (Claude Fable 5.2, Claude Opus 5.5,
// Gemini 4 Argon, GPT-6.3 Astra), appelés par le Space (route /discuter_modele) qui garde les clés secrètes.
// Ils répondent aux questions ; le verdict « arnaque ou pas » reste celui de KORA-lite, sur le téléphone.
// false = cachés du menu.
export const MODELES_EXTERNES_EN_LIGNE = true
// FORFAITS IA (GT5) : le paiement des pass passe par Chariow (page de paiement hébergée, Mobile Money).
// GT5_PAIEMENT_DEMO = true : MAQUETTE. Aucun argent n'est débité ; « Payer » simule la validation par code PIN
// et le pass est gardé dans le téléphone (web/forfaits.js). À mettre à false seulement quand la base
// Supabase et la notification de paiement Chariow (vérifiée par sa signature) seront branchées.
export const GT5_PAIEMENT_DEMO = true
// SUPABASE : la vraie réserve des pass (comptes, soldes, paiements Chariow vérifiés côté serveur).
// Voir docs/gt5-pass/GT5-moteur-des-pass.pdf. Seule la clé PUBLIQUE (anon) va ici, jamais la clé service_role.
// Vide = maquette (pass gardés sur le téléphone). Utilisée seulement quand GT5_PAIEMENT_DEMO = false.
export const SUPABASE_URL = ""
export const SUPABASE_CLE_PUBLIQUE = ""
