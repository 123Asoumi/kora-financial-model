package bj.kora.lite;

import android.app.DownloadManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Mise à jour de l'appli sans Play Store, sans blocage :
 * - version() : la version installée ;
 * - telecharger({ url, sha256, auto }) : télécharge l'APK par le gestionnaire de téléchargements
 *   d'Android, qui reprend tout seul après une coupure de réseau, continue si l'appli est fermée et
 *   affiche sa progression (évènement « progres » : pourcent, etat). auto = true : en Wi-Fi seulement,
 *   et la promesse rend la main tout de suite si le téléphone attend le Wi-Fi ({ enAttente: true }).
 *   Si le gestionnaire échoue, téléchargement direct avec reprise (en-tête Range) et 6 essais.
 *   L'empreinte SHA-256 est toujours vérifiée ; un fichier déjà téléchargé et sain n'est jamais
 *   retéléchargé.
 * - etat({ sha256 }) : { pret, silencieux, autorise } ;
 * - installer({ sha256 }) : installe par une session PackageInstaller. Android 12+ l'installe sans
 *   rien demander quand KORA-lite est l'installateur de l'appli installée (c'est le cas après une
 *   première mise à jour faite par KORA-lite) ; sinon Android demande de confirmer (évènement
 *   « installation » : confirmation, succes, erreur). Android n'accepte la mise à jour que si l'APK
 *   est signée avec la même clé (android/empreinte-cle.txt).
 * - nettoyer() : efface les APK téléchargées (appelé quand l'appli est à jour).
 */
@CapacitorPlugin(name = "MiseAJour")
public class MiseAJourPlugin extends Plugin {

    private static final String ACTION_INSTALLATION = "bj.kora.lite.INSTALLATION";
    private static final String PREFERENCES = "kora-mise-a-jour";
    private static final long ATTENTE_DEMARRAGE_MS = 45000;
    private static final int ESSAIS_DIRECTS = 6;

    private BroadcastReceiver recepteur;
    private volatile boolean occupe = false;

    private enum Fin { FINI, ECHEC, ATTENTE }

    @Override
    public void load() {
        recepteur = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                int statut = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                JSObject r = new JSObject();
                if (statut == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirmer = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
                    r.put("etat", "confirmation");
                    if (confirmer != null) {
                        confirmer.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try {
                            ctx.startActivity(confirmer);
                        } catch (Exception e) {
                            r.put("etat", "erreur");
                            r.put("message", "Android n'a pas pu afficher la confirmation.");
                        }
                    }
                } else if (statut == PackageInstaller.STATUS_SUCCESS) {
                    r.put("etat", "succes");
                } else {
                    r.put("etat", statut == PackageInstaller.STATUS_FAILURE_ABORTED ? "annulee" : "erreur");
                    String detail = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    r.put("message", detail == null ? "" : detail);
                }
                notifyListeners("installation", r);
            }
        };
        ContextCompat.registerReceiver(getContext(), recepteur, new IntentFilter(ACTION_INSTALLATION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        try {
            getContext().unregisterReceiver(recepteur);
        } catch (Exception ignore) {
            // déjà retiré
        }
    }

    @PluginMethod
    public void version(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("version", info.versionName);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Version inconnue", "VERSION");
        }
    }

    // ---------- où sont rangées les APK ----------

    /** Dossier des APK : stockage de l'appli (pas de permission), sinon le cache. */
    private File dossier() {
        File externe = getContext().getExternalFilesDir("mises-a-jour");
        File d = externe != null ? externe : new File(getContext().getCacheDir(), "mises-a-jour");
        d.mkdirs();
        return d;
    }

    private static String nom(String sha) {
        String s = sha == null ? "" : sha.trim().toLowerCase(Locale.ROOT);
        return "KORA-lite-" + (s.length() >= 16 ? s.substring(0, 16) : "sans-empreinte") + ".apk";
    }

    private static String empreinte(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] tampon = new byte[64 * 1024];
            int n;
            while ((n = in.read(tampon)) > 0) md.update(tampon, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        return hex.toString();
    }

    private static boolean sain(File f, String sha) {
        if (!f.isFile() || f.length() == 0) return false;
        if (sha == null || sha.trim().isEmpty()) return true; // ancienne publication sans empreinte : la signature d'Android protège encore
        try {
            return empreinte(f).equalsIgnoreCase(sha.trim());
        } catch (Exception e) {
            return false;
        }
    }

    private void progres(int pourcent, String etat) {
        JSObject p = new JSObject();
        p.put("pourcent", pourcent);
        p.put("etat", etat);
        notifyListeners("progres", p);
    }

    /** Android 12+ installe sans demander si KORA-lite est l'installateur de l'appli installée. */
    private boolean silencieux() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false;
        try {
            String paquet = getContext().getPackageName();
            InstallSourceInfo info = getContext().getPackageManager().getInstallSourceInfo(paquet);
            return paquet.equals(info.getInstallingPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private boolean autorise() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void etat(PluginCall call) {
        String sha = call.getString("sha256", "");
        new Thread(() -> {
            JSObject r = new JSObject();
            r.put("pret", sain(new File(dossier(), nom(sha)), sha));
            r.put("silencieux", silencieux());
            r.put("autorise", autorise());
            call.resolve(r);
        }).start();
    }

    @PluginMethod
    public void nettoyer(PluginCall call) {
        File[] vieux = dossier().listFiles();
        if (vieux != null) for (File f : vieux) f.delete();
        call.resolve();
    }

    // ---------- téléchargement ----------

    @PluginMethod
    public void telecharger(PluginCall call) {
        String adresse = call.getString("url");
        String sha = call.getString("sha256", "");
        boolean auto = Boolean.TRUE.equals(call.getBoolean("auto", false));
        if (adresse == null || !adresse.startsWith("https://")) {
            call.reject("Adresse de téléchargement invalide.", "ADRESSE");
            return;
        }
        synchronized (this) {
            if (occupe) {
                call.reject("Un téléchargement est déjà en cours.", "OCCUPE");
                return;
            }
            occupe = true;
        }
        new Thread(() -> {
            try {
                File d = dossier();
                File f = new File(d, nom(sha));
                JSObject r = new JSObject();
                if (!sain(f, sha)) {
                    File[] autres = d.listFiles();
                    if (autres != null) for (File a : autres) if (!a.getName().startsWith(f.getName())) a.delete();
                    Fin fin = getContext().getExternalFilesDir("mises-a-jour") != null ? parGestionnaire(adresse, f, auto) : Fin.ECHEC;
                    if (fin == Fin.ATTENTE) {
                        r.put("pret", false);
                        r.put("enAttente", true);
                        call.resolve(r);
                        return;
                    }
                    progres(100, "verification");
                    if (fin != Fin.FINI || !sain(f, sha)) {
                        // le gestionnaire d'Android a échoué (ou fichier abîmé) : téléchargement direct, avec reprise
                        f.delete();
                        direct(adresse, f);
                        if (!sain(f, sha)) {
                            f.delete();
                            call.reject("Le fichier téléchargé est abîmé (empreinte différente). KORA-lite réessaiera plus tard.", "EMPREINTE");
                            return;
                        }
                    }
                }
                r.put("pret", true);
                r.put("silencieux", silencieux());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Le téléchargement n'a pas abouti (" + e.getMessage() + "). KORA-lite reprendra plus tard.", "RESEAU");
            } finally {
                occupe = false;
            }
        }).start();
    }

    /** Par le gestionnaire de téléchargements d'Android : reprise automatique, continue appli fermée. */
    private Fin parGestionnaire(String adresse, File f, boolean auto) throws InterruptedException {
        DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return Fin.ECHEC;
        SharedPreferences prefs = getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        String cle = f.getName();
        long id = prefs.getLong("id-" + cle, -1);
        boolean ancienAuto = prefs.getBoolean("auto-" + cle, false);
        int statut = id >= 0 ? statut(dm, id) : -1;
        // demande manuelle alors qu'un téléchargement « Wi-Fi seulement » attend : on le relance sans restriction
        boolean relancer = statut < 0 || statut == DownloadManager.STATUS_FAILED
                || (statut == DownloadManager.STATUS_SUCCESSFUL && !f.isFile()) || (!auto && ancienAuto && statut != DownloadManager.STATUS_SUCCESSFUL);
        if (relancer) {
            if (id >= 0) dm.remove(id);
            f.delete();
            try {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(adresse))
                        .setTitle("KORA-lite : mise à jour")
                        .setDescription("Nouvelle version de KORA-lite")
                        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                        .setAllowedOverMetered(!auto)
                        .setAllowedOverRoaming(!auto)
                        .setDestinationInExternalFilesDir(getContext(), "mises-a-jour", f.getName());
                id = dm.enqueue(req);
            } catch (Exception e) {
                return Fin.ECHEC; // gestionnaire désactivé sur ce téléphone
            }
            prefs.edit().putLong("id-" + cle, id).putBoolean("auto-" + cle, auto).apply();
        }
        long debut = System.currentTimeMillis();
        while (true) {
            int st = -1, raison = 0;
            long recu = 0, total = -1;
            try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
                if (c != null && c.moveToFirst()) {
                    st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    raison = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                    recu = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                    total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                }
            } catch (Exception e) {
                st = -1;
            }
            int pct = total > 0 ? (int) (recu * 100 / total) : -1;
            if (st == DownloadManager.STATUS_SUCCESSFUL) {
                prefs.edit().remove("id-" + cle).remove("auto-" + cle).apply();
                return Fin.FINI;
            }
            if (st < 0 || st == DownloadManager.STATUS_FAILED) {
                if (id >= 0) dm.remove(id);
                prefs.edit().remove("id-" + cle).remove("auto-" + cle).apply();
                return Fin.ECHEC;
            }
            if (st == DownloadManager.STATUS_PAUSED) {
                boolean wifi = raison == DownloadManager.PAUSED_QUEUED_FOR_WIFI;
                progres(pct, wifi ? "attente-wifi" : "attente-reseau");
                if (auto) return Fin.ATTENTE; // le téléphone continuera seul ; KORA-lite regardera à la prochaine ouverture
            } else {
                progres(pct, "telechargement");
                // en attente sans jamais démarrer (gestionnaire bloqué) : on passe au téléchargement direct
                if (st == DownloadManager.STATUS_PENDING && recu == 0 && System.currentTimeMillis() - debut > ATTENTE_DEMARRAGE_MS) {
                    if (auto) return Fin.ATTENTE;
                    dm.remove(id);
                    prefs.edit().remove("id-" + cle).remove("auto-" + cle).apply();
                    return Fin.ECHEC;
                }
            }
            Thread.sleep(500);
        }
    }

    private static int statut(DownloadManager dm, long id) {
        try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
            if (c != null && c.moveToFirst()) return c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
        } catch (Exception ignore) {
            // inconnu
        }
        return -1;
    }

    /** Téléchargement direct, repris là où il s'est arrêté (en-tête Range), 6 essais espacés. */
    private void direct(String adresse, File f) throws Exception {
        File partiel = new File(f.getPath() + ".partiel");
        Exception derniere = null;
        for (int essai = 0; essai < ESSAIS_DIRECTS; essai++) {
            HttpURLConnection c = null;
            try {
                long deja = partiel.length();
                c = (HttpURLConnection) new URL(adresse).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                if (deja > 0) c.setRequestProperty("Range", "bytes=" + deja + "-");
                int code = c.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK && code != HttpURLConnection.HTTP_PARTIAL) throw new IOException("HTTP " + code);
                boolean reprise = code == HttpURLConnection.HTTP_PARTIAL;
                if (!reprise) deja = 0;
                long longueur = c.getContentLengthLong();
                long total = longueur > 0 ? deja + longueur : -1;
                long recu = deja;
                int dernier = -2;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(partiel, reprise)) {
                    byte[] tampon = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(tampon)) > 0) {
                        out.write(tampon, 0, n);
                        recu += n;
                        int pct = total > 0 ? (int) (recu * 100 / total) : -1;
                        if (pct != dernier) {
                            dernier = pct;
                            progres(pct, "telechargement");
                        }
                    }
                }
                if (total > 0 && partiel.length() < total) throw new IOException("téléchargement incomplet");
                if (!partiel.renameTo(f)) throw new IOException("fichier impossible à ranger");
                return;
            } catch (Exception e) {
                derniere = e;
                progres(-1, "attente-reseau");
                Thread.sleep(Math.min(30000L, 2000L << essai));
            } finally {
                if (c != null) c.disconnect();
            }
        }
        throw derniere != null ? derniere : new IOException("téléchargement impossible");
    }

    // ---------- installation ----------

    @PluginMethod
    public void installer(PluginCall call) {
        String sha = call.getString("sha256", "");
        File f = new File(dossier(), nom(sha));
        if (!f.isFile()) {
            call.reject("La mise à jour n'est pas encore téléchargée.", "PAS_PRET");
            return;
        }
        // Android 8+ : l'utilisateur doit autoriser KORA-lite à installer des applis (une seule fois)
        if (!autorise()) {
            Intent reglage = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            reglage.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(reglage);
            call.reject("Autorise KORA-lite à installer des applis : la mise à jour reprendra toute seule à ton retour.", "AUTORISATION");
            return;
        }
        new Thread(() -> {
            try {
                if (!sain(f, sha)) {
                    f.delete();
                    call.reject("Le fichier de mise à jour est abîmé : KORA-lite va le retélécharger.", "EMPREINTE");
                    return;
                }
                Context ctx = getContext();
                PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(ctx.getPackageName());
                params.setSize(f.length());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                }
                int idSession = pi.createSession(params);
                try (PackageInstaller.Session session = pi.openSession(idSession)) {
                    try (InputStream in = new FileInputStream(f); OutputStream out = session.openWrite("KORA-lite.apk", 0, f.length())) {
                        byte[] tampon = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(tampon)) > 0) out.write(tampon, 0, n);
                        session.fsync(out);
                    }
                    int drapeaux = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                    PendingIntent retour = PendingIntent.getBroadcast(ctx, idSession,
                            new Intent(ACTION_INSTALLATION).setPackage(ctx.getPackageName()), drapeaux);
                    session.commit(retour.getIntentSender());
                }
                JSObject r = new JSObject();
                r.put("silencieux", silencieux());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("L'installation n'a pas pu démarrer (" + e.getMessage() + ").", "INSTALLATION");
            }
        }).start();
    }
}
