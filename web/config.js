// Réglages de l'application KORA.
// SPACE_FON : le Space Hugging Face qui traduit le fon (dossier space/ du dépôt).
// Laisse vide ("") pour désactiver le fon.
export const SPACE_FON = "Augustino-80/kora-fon"
// ASSISTANT_EN_LIGNE : l'assistant libre (Qwen3-4B, sur le GPU du Space, route /discuter), seulement pour
// les questions qu'aucune fiche de web/reponses.js ne couvre. Jamais nécessaire pour le verdict.
// false = version gratuite : toutes les questions reçoivent une fiche ou les règles d'or, sans aucun appel au serveur.
export const ASSISTANT_EN_LIGNE = true
// MODELE_EN_LIGNE : où chercher un modèle KORA-lite plus récent (web/modele.json et web/kora_lite.json
// de la branche main). Au plus une fois par semaine, en Wi-Fi, vérifié par SHA-256. "" = jamais.
export const MODELE_EN_LIGNE = "https://raw.githubusercontent.com/123Asoumi/kora-financial-model/main/web/"
