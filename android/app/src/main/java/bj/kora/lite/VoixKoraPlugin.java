package bj.kora.lite;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * La voix de KORA dans l'appli Android (le moteur web d'Android n'a ni speechSynthesis
 * ni reconnaissance vocale) :
 * - parler(texte) : la voix française du téléphone ; évènements « parole » (debut / fin)
 *   pour que Korachoupi bouge la bouche ;
 * - ecouter() : la dictée en français du téléphone ; évènement « ecoute » (texte partiel) ;
 * - demarrerEcouteAppel() / finirEcouteAppel() : suivre un appel en français, sans serveur.
 *   La reconnaissance vocale du téléphone (hors ligne de préférence) est relancée après chaque
 *   phrase et le texte s'accumule ; évènement « appel » (texte cumulé, niveau, erreur).
 * Le fon passe par le service en ligne (voix et oreille fon), pas par ce plugin.
 */
@CapacitorPlugin(
        name = "VoixKora",
        permissions = @Permission(alias = "micro", strings = {Manifest.permission.RECORD_AUDIO})
)
public class VoixKoraPlugin extends Plugin {

    private final Handler principal = new Handler(Looper.getMainLooper());
    private TextToSpeech voix;
    private boolean voixPrete;
    private int etatVoix; // 0 : le moteur démarre ; 1 : prêt ; -1 : pas de voix française utilisable
    private String raisonVoix = "";
    private final List<PluginCall> enAttente = new ArrayList<>(); // « parler » demandé avant que le moteur soit prêt
    private SpeechRecognizer oreille;
    private PluginCall appelEcoute;
    // suivre un appel : écoute continue, relancée après chaque phrase
    private SpeechRecognizer oreilleAppel;
    private boolean suiviAppel;
    private final StringBuilder texteAppel = new StringBuilder();
    private String partielAppel = "";
    private int erreursDeSuite;
    private long dernierNiveau;

    @Override
    public void load() {
        voix = new TextToSpeech(getContext(), statut -> {
            if (statut != TextToSpeech.SUCCESS) {
                finirDemarrage(false, "Ce téléphone n'a pas de moteur de voix.");
                return;
            }
            // la première voix française disponible : France, puis français générique, Canada, Belgique
            boolean ok = false;
            for (Locale l : new Locale[]{Locale.FRANCE, Locale.FRENCH, Locale.CANADA_FRENCH, new Locale("fr", "BE")}) {
                int r = voix.setLanguage(l);
                if (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED) { ok = true; break; }
            }
            voix.setSpeechRate(0.95f);
            voix.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { evenement("debut", id); }
                @Override public void onDone(String id) { evenement("fin", id); }
                @Override public void onError(String id) { evenement("fin", id); }
                @Override public void onStop(String id, boolean interrompu) { evenement("fin", id); }
            });
            finirDemarrage(ok, ok ? "" : "Aucune voix française n'est installée sur ce téléphone.");
        });
    }

    private void finirDemarrage(boolean ok, String raison) {
        List<PluginCall> appels;
        synchronized (enAttente) {
            voixPrete = ok;
            etatVoix = ok ? 1 : -1;
            raisonVoix = raison;
            appels = new ArrayList<>(enAttente);
            enAttente.clear();
        }
        for (PluginCall c : appels) parler(c);
    }

    private void evenement(String etat, String id) {
        JSObject d = new JSObject();
        d.put("etat", etat);
        d.put("id", id);
        notifyListeners("parole", d);
    }

    @Override
    protected void handleOnDestroy() {
        if (voix != null) voix.shutdown();
        principal.post(() -> {
            if (oreille != null) oreille.destroy();
            suiviAppel = false;
            if (oreilleAppel != null) oreilleAppel.destroy();
        });
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------------ disponibilité
    @PluginMethod
    public void disponible(PluginCall call) {
        JSObject r = new JSObject();
        r.put("parole", voixPrete || etatVoix == 0);
        r.put("ecoute", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(r);
    }

    // ------------------------------------------------------------------ appel en cours ?
    /** { enCours, haut } : un appel (téléphone ou WhatsApp) est-il en cours, et le haut-parleur est-il mis ?
     *  Sert à KORA pour savoir quand l'appel qu'il suit est fini. Aucune autorisation nécessaire. */
    @PluginMethod
    public void etatAppel(PluginCall call) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int mode = am.getMode();
        JSObject r = new JSObject();
        r.put("enCours", mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION
                || mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_CALL_SCREENING);
        r.put("haut", am.isSpeakerphoneOn());
        call.resolve(r);
    }

    // ------------------------------------------------------------------ parler (français)
    @PluginMethod
    public void parler(PluginCall call) {
        String texte = call.getString("texte", "");
        synchronized (enAttente) {
            if (etatVoix == 0) { enAttente.add(call); return; } // le moteur démarre encore : on attend
        }
        if (!voixPrete || voix == null) {
            call.reject(raisonVoix.isEmpty() ? "La voix française du téléphone n'est pas disponible." : raisonVoix, "VOIX");
            return;
        }
        String id = "kora-" + System.currentTimeMillis();
        if (voix.speak(texte, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) {
            call.reject("La voix du téléphone a refusé de parler.", "VOIX");
            return;
        }
        JSObject r = new JSObject();
        r.put("id", id);
        call.resolve(r);
    }

    @PluginMethod
    public void arreter(PluginCall call) {
        if (voix != null) voix.stop();
        call.resolve();
    }

    // ------------------------------------------------------------------ écouter (dictée française)
    @PluginMethod
    public void ecouter(PluginCall call) {
        if (getPermissionState("micro") != PermissionState.GRANTED) {
            requestPermissionForAlias("micro", call, "apresMicro");
            return;
        }
        demarrerEcoute(call);
    }

    @PermissionCallback
    private void apresMicro(PluginCall call) {
        if (getPermissionState("micro") != PermissionState.GRANTED) {
            call.reject("Autorisation du micro refusée.", "MICRO");
            return;
        }
        demarrerEcoute(call);
    }

    /** Demande seulement l'autorisation du micro (pour l'enregistrement fon dans la page). */
    @PluginMethod
    public void autoriserMicro(PluginCall call) {
        if (getPermissionState("micro") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("micro", call, "apresAutorisation");
    }

    @PermissionCallback
    private void apresAutorisation(PluginCall call) {
        if (getPermissionState("micro") == PermissionState.GRANTED) call.resolve();
        else call.reject("Autorisation du micro refusée.", "MICRO");
    }

    private void demarrerEcoute(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("La reconnaissance vocale du téléphone n'est pas disponible.", "ECOUTE");
            return;
        }
        if (appelEcoute != null) appelEcoute.reject("Écoute remplacée.", "ANNULE");
        appelEcoute = call;
        principal.post(() -> {
            if (oreille != null) oreille.destroy();
            oreille = SpeechRecognizer.createSpeechRecognizer(getContext());
            oreille.setRecognitionListener(new Ecoute());
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            oreille.startListening(intent);
        });
    }

    @PluginMethod
    public void arreterEcoute(PluginCall call) {
        principal.post(() -> { if (oreille != null) oreille.stopListening(); });
        call.resolve();
    }

    // ------------------------------------------------------------------ suivre un appel (français, sans serveur)
    @PluginMethod
    public void demarrerEcouteAppel(PluginCall call) {
        if (getPermissionState("micro") != PermissionState.GRANTED) {
            requestPermissionForAlias("micro", call, "apresMicroAppel");
            return;
        }
        lancerSuiviAppel(call);
    }

    @PermissionCallback
    private void apresMicroAppel(PluginCall call) {
        if (getPermissionState("micro") != PermissionState.GRANTED) {
            call.reject("Autorisation du micro refusée.", "MICRO");
            return;
        }
        lancerSuiviAppel(call);
    }

    private void lancerSuiviAppel(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("La reconnaissance vocale du téléphone n'est pas disponible.", "ECOUTE");
            return;
        }
        principal.post(() -> {
            texteAppel.setLength(0);
            partielAppel = "";
            erreursDeSuite = 0;
            suiviAppel = true;
            ecouterUnePhrase();
            call.resolve();
        });
    }

    /** Une phrase : le reconnaisseur d'Android s'arrête après un silence, on le relance aussitôt. */
    private void ecouterUnePhrase() {
        if (!suiviAppel) return;
        if (oreilleAppel != null) oreilleAppel.destroy();
        oreilleAppel = SpeechRecognizer.createSpeechRecognizer(getContext());
        oreilleAppel.setRecognitionListener(new EcouteAppel());
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true) // pack français hors ligne, s'il est installé
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L);
        oreilleAppel.startListening(intent);
    }

    private void evenementAppel(String etat, String detail) {
        JSObject d = new JSObject();
        d.put("etat", etat);
        d.put("texte", (texteAppel + " " + partielAppel).trim());
        if (detail != null) d.put("detail", detail);
        notifyListeners("appel", d);
    }

    @PluginMethod
    public void finirEcouteAppel(PluginCall call) {
        principal.post(() -> {
            suiviAppel = false;
            if (oreilleAppel != null) { oreilleAppel.destroy(); oreilleAppel = null; }
            // la dernière phrase, coupée par la fin de l'appel : on garde ce qui a été entendu
            if (!partielAppel.isEmpty()) { texteAppel.append(' ').append(partielAppel); partielAppel = ""; }
            JSObject r = new JSObject();
            r.put("texte", texteAppel.toString().trim());
            call.resolve(r);
        });
    }

    private class EcouteAppel implements RecognitionListener {
        private String premier(Bundle b) {
            ArrayList<String> l = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            return l == null || l.isEmpty() ? "" : l.get(0);
        }
        @Override public void onReadyForSpeech(Bundle p) { }
        @Override public void onBeginningOfSpeech() { }
        @Override public void onRmsChanged(float db) {
            long t = System.currentTimeMillis();
            if (t - dernierNiveau < 150) return;
            dernierNiveau = t;
            JSObject d = new JSObject();
            d.put("etat", "niveau");
            d.put("niveau", Math.max(0f, Math.min(1f, (db + 2f) / 12f))); // environ -2 à 10 dB
            notifyListeners("appel", d);
        }
        @Override public void onBufferReceived(byte[] b) { }
        @Override public void onEndOfSpeech() { }
        @Override public void onEvent(int t, Bundle p) { }
        @Override public void onPartialResults(Bundle b) {
            if (!suiviAppel) return;
            partielAppel = premier(b);
            evenementAppel("texte", null);
        }
        @Override public void onResults(Bundle b) {
            if (!suiviAppel) return;
            String phrase = premier(b);
            if (phrase.isEmpty()) phrase = partielAppel;
            if (!phrase.isEmpty()) texteAppel.append(' ').append(phrase);
            partielAppel = "";
            erreursDeSuite = 0;
            evenementAppel("texte", null);
            principal.post(VoixKoraPlugin.this::ecouterUnePhrase);
        }
        @Override public void onError(int code) {
            if (!suiviAppel) return;
            if (!partielAppel.isEmpty()) { texteAppel.append(' ').append(partielAppel); partielAppel = ""; }
            // silence ou rien compris : normal pendant un appel, on relance
            if (code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                erreursDeSuite = 0;
                principal.post(VoixKoraPlugin.this::ecouterUnePhrase);
                return;
            }
            // occupé (le micro est pris un instant) : on réessaie un peu plus tard, quelques fois
            erreursDeSuite++;
            if (erreursDeSuite <= 3 && (code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || code == SpeechRecognizer.ERROR_CLIENT)) {
                principal.postDelayed(VoixKoraPlugin.this::ecouterUnePhrase, 600);
                return;
            }
            // micro coupé pendant l'appel (ERROR_AUDIO), pack français hors ligne absent (codes 12, 13), réseau…
            String raison = code == SpeechRecognizer.ERROR_AUDIO ? "le téléphone coupe le micro pendant l'appel"
                    : code == 12 || code == 13 ? "le français hors ligne n'est pas installé sur ce téléphone"
                    : code == SpeechRecognizer.ERROR_NETWORK || code == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "la reconnaissance vocale demande internet sur ce téléphone"
                    : code == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "le micro n'est pas autorisé"
                    : "la reconnaissance vocale s'est arrêtée (code " + code + ")";
            suiviAppel = false;
            evenementAppel("echec", raison);
        }
    }

    private class Ecoute implements RecognitionListener {
        private String premier(Bundle b) {
            ArrayList<String> l = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            return l == null || l.isEmpty() ? "" : l.get(0);
        }
        @Override public void onReadyForSpeech(Bundle p) { JSObject d = new JSObject(); d.put("etat", "pret"); notifyListeners("ecoute", d); }
        @Override public void onBeginningOfSpeech() { }
        @Override public void onRmsChanged(float v) { }
        @Override public void onBufferReceived(byte[] b) { }
        @Override public void onEndOfSpeech() { }
        @Override public void onEvent(int t, Bundle p) { }
        @Override public void onPartialResults(Bundle b) {
            JSObject d = new JSObject();
            d.put("etat", "partiel");
            d.put("texte", premier(b));
            notifyListeners("ecoute", d);
        }
        @Override public void onResults(Bundle b) {
            if (appelEcoute == null) return;
            JSObject r = new JSObject();
            r.put("texte", premier(b));
            appelEcoute.resolve(r);
            appelEcoute = null;
        }
        @Override public void onError(int code) {
            if (appelEcoute == null) return;
            String raison = code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                    ? "Je n'ai rien entendu." : "La dictée a échoué (code " + code + ").";
            appelEcoute.reject(raison, code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "SILENCE" : "ECOUTE");
            appelEcoute = null;
        }
    }
}
