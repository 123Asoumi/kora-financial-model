"""Fabrique docs/gt5-pass/GT5-moteur-des-pass.pdf à partir de ce fichier et du code de supabase/.

    python3 docs/gt5-pass/fabriquer-pdf.py

Le texte est ici ; les annexes (SQL, fonctions) sont lues dans supabase/ pour rester à jour.
Rendu : Chromium (Playwright), déjà installé dans l'environnement de développement.
"""
import html
import pathlib
import subprocess

RACINE = pathlib.Path(__file__).resolve().parents[2]
ICI = pathlib.Path(__file__).resolve().parent
SQL = RACINE / "supabase/migrations/20261215000000_gt5_pass.sql"
FONCTIONS = [
    RACINE / "supabase/functions/discuter/index.ts",
    RACINE / "supabase/functions/creer-paiement/index.ts",
    RACINE / "supabase/functions/webhook-chariow/index.ts",
    RACINE / "supabase/functions/_shared/signature.ts",
]


def code(chemin: pathlib.Path) -> str:
    rel = chemin.relative_to(RACINE)
    return f'<h3 class="fichier">{rel}</h3><pre>{html.escape(chemin.read_text())}</pre>'


SCHEMA = """
<svg viewBox="0 0 720 330" class="schema" xmlns="http://www.w3.org/2000/svg" font-family="Inter" font-size="12">
  <defs><marker id="f" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0,0 L10,5 L0,10 z" fill="#4b3bbd"/></marker></defs>
  <!-- téléphone -->
  <rect x="10" y="110" width="150" height="110" rx="14" fill="#f1eefe" stroke="#5b47e0"/>
  <text x="85" y="138" text-anchor="middle" font-weight="700">App KORA</text>
  <text x="85" y="156" text-anchor="middle" fill="#555">(téléphone)</text>
  <text x="85" y="182" text-anchor="middle" fill="#555">affiche solde,</text>
  <text x="85" y="198" text-anchor="middle" fill="#555">achète, discute</text>
  <!-- supabase -->
  <rect x="250" y="10" width="220" height="200" rx="14" fill="#ecfdf3" stroke="#1f9d55"/>
  <text x="360" y="34" text-anchor="middle" font-weight="700">Supabase</text>
  <rect x="265" y="46" width="190" height="28" rx="7" fill="#fff" stroke="#1f9d55"/><text x="360" y="65" text-anchor="middle">Auth : comptes</text>
  <rect x="265" y="80" width="190" height="28" rx="7" fill="#fff" stroke="#1f9d55"/><text x="360" y="99" text-anchor="middle">Base : pass = compteurs</text>
  <rect x="265" y="114" width="190" height="28" rx="7" fill="#fff" stroke="#1f9d55"/><text x="360" y="133" text-anchor="middle">Realtime : notifications</text>
  <rect x="265" y="148" width="190" height="50" rx="7" fill="#fff" stroke="#1f9d55"/>
  <text x="360" y="167" text-anchor="middle">Fonctions serveur</text>
  <text x="360" y="186" text-anchor="middle" fill="#555" font-size="11">creer-paiement · webhook-chariow</text>
  <!-- chariow -->
  <rect x="560" y="20" width="150" height="80" rx="14" fill="#fff7e6" stroke="#d98b00"/>
  <text x="635" y="52" text-anchor="middle" font-weight="700">Chariow</text>
  <text x="635" y="72" text-anchor="middle" fill="#555">(porteur du projet)</text>
  <rect x="560" y="130" width="150" height="70" rx="14" fill="#fff" stroke="#999"/>
  <text x="635" y="160" text-anchor="middle" font-weight="700">Opérateur</text>
  <text x="635" y="178" text-anchor="middle" fill="#555">MTN / Moov MoMo</text>
  <!-- space -->
  <rect x="250" y="250" width="220" height="70" rx="14" fill="#ecfdf3" stroke="#1f9d55"/>
  <text x="360" y="273" text-anchor="middle" font-weight="700">Fonction « discuter » (Supabase)</text>
  <text x="360" y="293" text-anchor="middle" fill="#555">appelle directement les API</text>
  <text x="360" y="309" text-anchor="middle" fill="#555" font-size="11">Claude · Gemini · GPT</text>
  <rect x="560" y="250" width="150" height="70" rx="14" fill="#fff" stroke="#999"/>
  <text x="635" y="280" text-anchor="middle" font-weight="700">Anthropic · Google</text>
  <text x="635" y="298" text-anchor="middle" font-weight="700">OpenAI</text>
  <!-- flèches -->
  <line x1="160" y1="140" x2="262" y2="165" stroke="#4b3bbd" stroke-width="2" marker-end="url(#f)"/>
  <text x="170" y="128" fill="#4b3bbd" font-weight="700">1 payer</text>
  <line x1="470" y1="165" x2="557" y2="70" stroke="#4b3bbd" stroke-width="2" marker-end="url(#f)"/>
  <text x="482" y="104" fill="#4b3bbd" font-weight="700">2</text>
  <line x1="635" y1="100" x2="635" y2="127" stroke="#4b3bbd" stroke-width="2" marker-end="url(#f)"/>
  <text x="645" y="120" fill="#4b3bbd" font-weight="700">3 PIN</text>
  <path d="M560,60 C520,60 500,150 472,180" fill="none" stroke="#1f9d55" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#f)"/>
  <text x="508" y="140" fill="#1f9d55" font-weight="700">4 webhook</text>
  <line x1="262" y1="128" x2="162" y2="185" stroke="#1f9d55" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#f)"/>
  <text x="168" y="236" fill="#1f9d55" font-weight="700">5 « SMS » in-app</text>
  <line x1="160" y1="205" x2="262" y2="275" stroke="#2f6fde" stroke-width="2" marker-end="url(#f)"/>
  <text x="140" y="268" fill="#2f6fde" font-weight="700">message</text>
  <line x1="360" y1="247" x2="360" y2="212" stroke="#2f6fde" stroke-width="2" marker-end="url(#f)"/>
  <text x="368" y="236" fill="#2f6fde" font-size="11">réserver / confirmer</text>
  <line x1="470" y1="285" x2="557" y2="285" stroke="#2f6fde" stroke-width="2" marker-end="url(#f)"/>
</svg>
"""

CORPS = f"""
<section class="couverture">
  <p class="sur">GT5 · l'opérateur de l'IA</p>
  <h1>Le moteur des pass IA</h1>
  <p class="sous">Architecture des données Supabase et branchement Chariow</p>
  <p class="meta">Document technique · version 3 · 15 décembre 2026</p>
  <div class="encadre">
    <p><b>En une phrase :</b> les pass s'achètent en Mobile Money via Chariow, et c'est Supabase qui
    garde le compteur de chaque client — comme le système de facturation d'un opérateur. Le téléphone
    ne fait qu'afficher.</p>
    <p><b>Ce qui est fourni et déjà testé :</b> la migration SQL complète (tables, fonctions, sécurité, grille)
    et les deux fonctions serveur. Il reste à créer le projet, appliquer, configurer et brancher.</p>
  </div>
  <table class="qui">
    <tr><th>Qui</th><th>Fait quoi</th></tr>
    <tr><td><b>Supabase</b> (toi, le destinataire)</td><td>Projet, comptes, base, fonctions serveur, secrets, tâches planifiées. Parties 3 à 8.</td></tr>
    <tr><td><b>Chariow</b> (porteur du projet)</td><td>Les 18 produits, la clé API, le webhook et son secret. Partie 9.</td></tr>
    <tr><td><b>App</b> (équipe KORA)</td><td>Déjà prête : il suffit de lui donner l'URL et la clé publique. Partie 10.</td></tr>
  </table>
</section>

<h2>1. Le contexte en bref</h2>
<p>KORA est une app anti-arnaque gratuite (KORA.lite, qui marche sans internet). GT5 y ajoute
« les forfaits Internet, mais pour l'IA » : pour un usage général (cours, exposés, mails, code), le client
achète un <b>pass</b> en Mobile Money, sans abonnement ni carte bancaire.</p>
<table>
<tr><th>Offre</th><th>Modèles</th><th>Plafond par réponse</th></tr>
<tr><td>KORA.lite</td><td>dans le téléphone</td><td>gratuit</td></tr>
<tr><td>Pass Pro</td><td>Claude Opus 5.5 <i>ou</i> Gemini 4 Argon</td><td>800 jetons (Opus) · 500 (Gemini)</td></tr>
<tr><td>Pass Premium</td><td>Claude Fable 5.2 <i>ou</i> GPT-6.3 Astra</td><td>500 jetons</td></tr>
<tr><td>Débit réduit</td><td>Claude Haiku 5.5, après un premier pass</td><td>gratuit, 30 messages par jour</td></tr>
</table>
<p>La grille (9 montants × 2 familles = 18 produits) :</p>
<table class="grille">
<tr><th>Prix</th><th>Validité</th><th>Catégorie</th><th>Opus 5.5</th><th>Gemini 4 Argon</th><th>Premium</th></tr>
<tr><td>100 F</td><td>24 h</td><td>Jour</td><td>3</td><td>5</td><td>2</td></tr>
<tr><td>200 F</td><td>24 h</td><td>Jour</td><td>6</td><td>10</td><td>5</td></tr>
<tr><td>300 F</td><td>24 h</td><td>Jour</td><td>9</td><td>15</td><td>7</td></tr>
<tr><td>500 F</td><td>24 h</td><td>Jour</td><td>16</td><td>25</td><td>12</td></tr>
<tr><td>1 000 F</td><td>3 jours</td><td>Semaine</td><td>33</td><td>50</td><td>25</td></tr>
<tr><td>2 000 F</td><td>7 jours</td><td>Semaine</td><td>70</td><td>100</td><td>50</td></tr>
<tr><td>3 000 F</td><td>15 jours</td><td>Mois</td><td>105</td><td>150</td><td>75</td></tr>
<tr><td>5 000 F</td><td>30 jours</td><td>Mois</td><td>180</td><td>250</td><td>125</td></tr>
<tr><td>10 000 F</td><td>30 jours</td><td>Maxi</td><td>360</td><td>500</td><td>250</td></tr>
</table>
<p class="note">Un pass Pro donne 16 messages Opus <b>ou</b> 25 Gemini (on peut mélanger : 8 Opus puis 12 Gemini).
Une « réponse longue » compte pour 2 messages. Au bout de 20 messages, la conversation est résumée.</p>

<h2>2. Les règles à respecter (non négociables)</h2>
<ul>
<li><b>Clés API</b> (Claude, OpenAI, Google, Chariow, et la clé <code>service_role</code> de Supabase) : uniquement sur le serveur, jamais dans l'app.</li>
<li><b>Paiement :</b> chaque notification Chariow est vérifiée par sa <b>signature</b> avant d'activer un pass.</li>
<li><b>Prix :</b> toujours relu dans le catalogue côté serveur, jamais pris dans ce qu'envoie le téléphone.</li>
<li><b>Crédits</b> en circuit fermé, non convertibles en argent (règles BCEAO) : aucune route de remboursement ni de retrait.</li>
<li><b>Transparence :</b> solde et date d'expiration toujours visibles ; aucune bascule cachée vers un modèle moins cher.</li>
<li><b>Données personnelles :</b> on ne stocke <b>jamais</b> le contenu des conversations — seulement modèle, coût, date.</li>
</ul>

<h2>3. Vue d'ensemble</h2>
{SCHEMA}
<ol>
<li>Le client choisit un pass dans l'app ; l'app appelle la fonction <code>creer-paiement</code>.</li>
<li>La fonction crée un achat <i>en attente</i> avec une référence unique et demande le paiement à Chariow.</li>
<li>Le client tape son PIN Mobile Money <b>chez l'opérateur</b>, jamais dans KORA.</li>
<li>Chariow appelle <code>webhook-chariow</code> ; la signature est vérifiée, puis le pass (le compteur) est créé.</li>
<li>Une notification « Ton Pass Pro 500 F est actif… » arrive en direct dans l'app (Realtime).</li>
</ol>
<p>Ensuite, à chaque message, la fonction <code>discuter</code> <b>réserve</b> le coût avant d'appeler le modèle, puis <b>confirme</b>
si la réponse est arrivée, ou <b>annule</b> si le modèle a échoué (le client ne paie pas une réponse qu'il n'a pas eue).</p>

<h2>4. Les comptes (Supabase Auth)</h2>
<p>Un pass appartient à une personne : il faut des comptes. Recommandé : <b>connexion par numéro de téléphone
avec code SMS</b> (c'est le numéro Mobile Money, le public le connaît). Cela demande un fournisseur SMS branché dans
Supabase (réglages Auth → Phone). Pour démarrer sans frais SMS, la connexion par <b>e-mail avec code</b> marche aussi.
Le choix est à faire ensemble ; la base ne dépend pas de ce choix (tout pointe vers <code>auth.users</code>).</p>

<h2>5. Les tables</h2>
<p>Unité de compte : le <b>millionième de pass</b>. Un pass vaut 1 000 000 ; un message coûte
<code>floor(1 000 000 / quota)</code>. Exemple Pro 500 F : 1 message Opus = 62 500, 1 message Gemini = 40 000.
Tout reste en nombres entiers exacts, et « 16 Opus <i>ou</i> 25 Gemini » tombe juste.</p>
<table class="tables">
<tr><th>Table</th><th>Rôle</th><th>Champs clés</th><th>L'app peut…</th></tr>
<tr><td>modeles</td><td>les 5 modèles, leur famille et leur plafond</td><td>id, famille, quota, plafond_jetons</td><td>lire</td></tr>
<tr><td>offres</td><td>la grille (9 montants)</td><td>prix_fcfa, validite, quotas</td><td>lire</td></tr>
<tr><td>produits</td><td>offre × famille = 18 produits</td><td><b>chariow_produit_id</b></td><td>lire</td></tr>
<tr><td>achats</td><td>étape 3 : une demande de paiement</td><td>reference (unique), statut, prix_fcfa, chariow_vente_id</td><td>lire les siens</td></tr>
<tr><td>pass</td><td>étape 4 : <b>le compteur</b></td><td>quotas copiés, consomme_millioniemes, expire_le, alertes</td><td>lire les siens</td></tr>
<tr><td>consommations</td><td>une ligne par message (sans contenu)</td><td>reservation, pass_id, modele, messages, statut</td><td>rien</td></tr>
<tr><td>debit_reduit</td><td>compteur gratuit par jour (heure du Bénin)</td><td>jour, utilises</td><td>rien</td></tr>
<tr><td>notifications</td><td>étape 5 : les « SMS » in-app et alertes</td><td>type, texte, lu</td><td>lire, marquer lu</td></tr>
<tr><td>evenements_chariow</td><td>journal des webhooks (anti-doublon)</td><td>id, traite, erreur</td><td>rien</td></tr>
</table>
<p>Statuts d'un achat : <code>en_attente</code> → <code>paye</code> (pass créé) ou <code>echoue</code> ou
<code>expire</code> (1 h après la limite de 10 minutes). Un paiement arrivé en retard est quand même honoré.</p>

<h2>6. Les fonctions de la base</h2>
<table>
<tr><th>Fonction</th><th>Appelée par</th><th>Ce qu'elle fait</th></tr>
<tr><td>mon_solde()</td><td>l'app</td><td>le solde du client connecté : pass actifs, messages restants par modèle, débit réduit restant</td></tr>
<tr><td>creer_achat(utilisateur, produit)</td><td>creer-paiement</td><td>crée l'achat en attente au prix du catalogue ; 3 paiements en attente au plus</td></tr>
<tr><td>activer_pass(reference, vente, montant, devise)</td><td>webhook-chariow</td><td>vérifie montant et devise, crée le pass, écrit la notification ; <b>rejouable sans doublon</b></td></tr>
<tr><td>utilisateur_par_telephone(tel)</td><td>creer-paiement</td><td>« Pour un proche » : retrouve le compte KORA d'un numéro (le proche doit avoir un compte)</td></tr>
<tr><td>echec_achat(reference)</td><td>webhook-chariow</td><td>marque l'échec et prévient le client (rien n'a été débité)</td></tr>
<tr><td>reserver(utilisateur, modele, 1 ou 2)</td><td>discuter</td><td>bloque le coût, d'abord sur le pass qui expire le plus tôt ; rend null si solde insuffisant</td></tr>
<tr><td>confirmer(reservation)</td><td>discuter</td><td>valide le décompte, déclenche les alertes 50 / 80 / 100 %</td></tr>
<tr><td>annuler(reservation)</td><td>discuter</td><td>rend le crédit si le modèle n'a pas répondu</td></tr>
<tr><td>entretien()</td><td>pg_cron, toutes les 5 min</td><td>expire les vieux achats, annule les réservations bloquées, prévient 2 h avant l'expiration</td></tr>
</table>
<p class="note">Les réservations verrouillent les pass (<code>FOR UPDATE</code>) : deux messages envoyés en même temps
ne peuvent pas dépenser le même crédit.</p>

<h2>7. Sécurité</h2>
<ul>
<li><b>RLS activé sur toutes les tables.</b> Le client lit ses propres pass, achats et notifications ; rien d'autre.</li>
<li><b>Aucune écriture depuis l'app</b> (droits retirés), sauf marquer une notification comme lue (colonne <code>lu</code> seule).</li>
<li>Les fonctions d'écriture ne s'exécutent qu'avec la clé <code>service_role</code>  : les trois fonctions serveur uniquement.</li>
<li><code>webhook-chariow</code> se déploie <b>sans</b> vérification JWT (Chariow n'a pas de compte) : c'est la signature HMAC qui l'authentifie.</li>
<li>Le journal des webhooks ne garde ni téléphone ni e-mail du client.</li>
</ul>

<h2>8. Mise en place, pas à pas</h2>
<ol class="etapes">
<li>Créer le projet Supabase (région la plus proche, par exemple Europe de l'Ouest).</li>
<li>Auth : activer la connexion choisie (téléphone + SMS, ou e-mail + code).</li>
<li>Appliquer la migration : <code>supabase db push</code> (fichier en annexe A).</li>
<li>Activer l'extension <b>pg_cron</b> et planifier : <code>select cron.schedule('gt5-entretien', '*/5 * * * *', 'select public.entretien()');</code></li>
<li>Vérifier que <code>notifications</code> et <code>pass</code> sont dans la publication Realtime (la migration les ajoute).</li>
<li>Déployer les fonctions : <code>supabase functions deploy discuter</code>, <code>supabase functions deploy creer-paiement</code> et
    <code>supabase functions deploy webhook-chariow --no-verify-jwt</code>.</li>
<li>Secrets des modèles : <code>supabase secrets set ANTHROPIC_API_KEY=… GEMINI_API_KEY=… OPENAI_API_KEY=…</code>.</li>
<li>Secrets Chariow : <code>supabase secrets set CHARIOW_API_KEY=… CHARIOW_API_URL=… CHARIOW_WEBHOOK_SECRET=…</code>
    (valeurs fournies par le responsable Chariow, partie 9).</li>
<li>Remplir <code>produits.chariow_produit_id</code> pour les 18 produits (liste fournie par le responsable Chariow).</li>
<li>Donner à l'équipe KORA : l'URL du projet et la clé <b>publique</b> (anon) pour l'app. La clé <code>service_role</code>
    ne quitte jamais Supabase.</li>
<li>Faire les tests de la partie 11.</li>
</ol>

<h2>9. La partie Chariow (porteur du projet)</h2>
<p><b>Confirmé dans la documentation Chariow</b> (chariow.dev) : l'API s'authentifie par clé API
(<code>Authorization: Bearer</code>, avec des droits comme <code>webhooks.read</code> / <code>webhooks.write</code>) ;
la signature d'un webhook est un <b>HMAC-SHA256 du corps brut</b>, en hexadécimal préfixé <code>sha256=</code>,
et l'exemple de la doc la lit dans l'en-tête <code>x-chariow-signature</code>. C'est ce que fait déjà
<code>_shared/signature.ts</code> (testé).</p>
<p><b>À faire dans Chariow</b> :</p>
<ol>
<li>Créer les <b>18 produits</b> (Pro et Premium × 9 montants, en XOF) et noter leurs identifiants.</li>
<li>Créer une clé API (droits : ventes / paiements, webhooks).</li>
<li>Déclarer le webhook : URL <code>https://&lt;projet&gt;.supabase.co/functions/v1/webhook-chariow</code>,
    événements « vente réussie » et « vente échouée », et noter le <b>secret de signature</b>.</li>
</ol>
<p><b>À vérifier dans la doc Chariow, puis à transmettre</b> (ces points n'ont pas pu être lus et sont marqués
« À ADAPTER » dans le code) :</p>
<table>
<tr><th>Question</th><th>Où ça sert</th></tr>
<tr><td>Comment créer un paiement par l'API (adresse, champs) ? Y a-t-il un paiement Mobile Money « push » ?</td><td>creer-paiement : <code>demanderPaiementChariow()</code></td></tr>
<tr><td>Peut-on joindre <b>notre référence</b> (<code>GT5-…</code>) à la vente (metadata, champ personnalisé) et la retrouve-t-on dans le webhook ?</td><td>indispensable pour savoir quel achat activer</td></tr>
<tr><td>Noms exacts des événements et des champs du webhook (id de l'événement, id de vente, montant, devise, référence)</td><td>webhook-chariow : <code>lireEvenement()</code></td></tr>
<tr><td>Nom exact de l'en-tête de signature</td><td>secret <code>CHARIOW_SIGNATURE_HEADER</code></td></tr>
<tr><td>Y a-t-il un mode test (sandbox) ?</td><td>les tests de la partie 11</td></tr>
</table>
<p class="note">Si Chariow ne permet pas de transporter notre référence, solution de repli : retrouver l'achat
en attente par numéro de téléphone + produit + montant. C'est moins sûr ; à n'utiliser que si nécessaire.</p>

<h2>10. L'app et la fonction « discuter » (équipe KORA)</h2>
<p><b>L'app est prête</b> : <code>web/forfaits.js</code> contient déjà le mode Supabase (<code>creerReserveSupabase</code>),
avec les écrans de connexion (numéro + code SMS), « Pour qui ? », l'attente du paiement (validé, refusé, délai dépassé)
et la cloche des notifications. Pour l'activer, il suffit de remplir dans <code>web/config.js</code> :
<code>SUPABASE_URL</code>, <code>SUPABASE_CLE_PUBLIQUE</code> (clé <b>anon</b>), et de passer <code>GT5_PAIEMENT_DEMO</code> à false.</p>
<ul>
<li>Solde : <code>supabase.rpc('mon_solde')</code> ; connexion : <code>signInWithOtp</code> / <code>verifyOtp</code> (type sms).</li>
<li>Achat : <code>supabase.functions.invoke('creer-paiement', {{ body: {{ produit: 'pro-p500', proche?: '+22901…' }} }})</code>,
    puis lecture du statut de l'achat toutes les 3 s et écoute en direct de <code>notifications</code>.</li>
<li>Le décompte quitte le téléphone : c'est le serveur qui le fait.</li>
</ul>
<p><b>La fonction <code>discuter</code></b> (annexe B) appelle <b>directement</b> les API d'Anthropic, Google et OpenAI, avec leurs
SDK officiels. Pour chaque message : elle vérifie qui est le client (sa session), <code>reserver</code> → appel du modèle →
<code>confirmer</code> (ou <code>annuler</code> si le modèle n'a pas répondu). Elle renvoie la réponse, le nouveau solde et
l'éventuelle alerte ; sans solde, elle répond 402 et le modèle n'est pas appelé. Elle applique les quatre règles de la grille :
plafond de 800 jetons (Opus) ou 500 (les autres), doublé pour une réponse longue ; cache ; effort « low » sur Claude ;
résumé de la conversation (action <code>resumer</code>, avec le débit réduit, non décompté). Aucun contenu de conversation
n'est enregistré : seules les erreurs techniques sont journalisées.</p>
<p class="note">Le Space Hugging Face ne sert plus aux grands modèles. Il garde ce qui tourne sur des modèles hébergés chez
Hugging Face (traduction et voix en fon).</p>

<h2>11. Tests</h2>
<p><b>Déjà passés</b> sur PostgreSQL 16 avec la migration de l'annexe A :</p>
<table class="tests">
<tr><td>Sans pass : message refusé, débit réduit refusé</td><td>✓</td></tr>
<tr><td>Achat 500 F en attente ; montant faux (400 F) refusé ; bon montant → pass créé</td><td>✓</td></tr>
<tr><td>Webhook rejoué : aucun second pass</td><td>✓</td></tr>
<tr><td>8 messages Opus : il reste 8 Opus ou 12 Gemini ; alerte 50 %</td><td>✓</td></tr>
<tr><td>Réservation de 2 puis annulation : crédit rendu</td><td>✓</td></tr>
<tr><td>Épuisement : alertes 80 % puis 100 %, solde à zéro</td><td>✓</td></tr>
<tr><td>Débit réduit : exactement 30 accordés dans la journée</td><td>✓</td></tr>
<tr><td>Deux pass Premium empilés, réponse longue à cheval sur les deux</td><td>✓</td></tr>
<tr><td>6 messages simultanés sur un pass de 3 : 3 acceptés, 3 refusés, pas de dépassement</td><td>✓</td></tr>
<tr><td>Un client ne voit pas les pass d'un autre ; l'app ne peut ni écrire ni réserver ni activer</td><td>✓</td></tr>
<tr><td>Signature : bonne acceptée ; corps modifié, mauvais secret, en-tête absent refusés</td><td>✓</td></tr>
<tr><td>discuter (API simulées) : Opus 800 jetons, effort low, cache, secours en cas de refus ; réponse longue = 1 600 jetons et 2 messages</td><td>✓</td></tr>
<tr><td>discuter : sans solde → 402 sans appeler le modèle ; panne du modèle → crédit rendu ; Gemini et GPT plafonnés à 500</td><td>✓</td></tr>
<tr><td>discuter : vérifiée par TypeScript strict contre les SDK officiels (Anthropic, OpenAI, Google, Supabase)</td><td>✓</td></tr>
<tr><td>App en mode Supabase (serveur simulé) : connexion par code, paiement, activation, 8 messages décomptés, refus 402</td><td>✓</td></tr>
</table>
<p><b>À faire sur le vrai projet</b> : un achat réel de 100 F de bout en bout (mode test Chariow s'il existe),
un webhook envoyé deux fois, un webhook à signature fausse (doit répondre 401), et une coupure de la fonction <code>discuter</code> pendant
une réponse (la réservation doit être annulée par <code>entretien()</code> au bout de 5 minutes).</p>

<h2>12. Points ouverts</h2>
<ul>
<li><b>Comptes :</b> téléphone + SMS ou e-mail + code (coût du fournisseur SMS).</li>
<li><b>Conservation des achats :</b> aujourd'hui, supprimer un compte supprime ses achats. La comptabilité impose
peut-être de les garder (anonymisés) : à valider avant la mise en production.</li>
<li><b>Plus tard :</b> transfert de crédits avec plafond, report des crédits non utilisés, rapports entreprises
(sans contenu des conversations). « Pour un proche » est déjà prévu : le proche reçoit le pass, l'acheteur une notification.</li>
</ul>

<h2 class="annexe">Annexe A · Migration SQL</h2>
{code(SQL)}
<h2 class="annexe">Annexe B · Fonctions serveur</h2>
{"".join(code(f) for f in FONCTIONS)}
"""

STYLE = """
@page { size: A4; margin: 18mm 16mm 18mm 16mm; }
body { font-family: Inter, sans-serif; font-size: 10.5pt; color: #1b1830; line-height: 1.45; }
h1 { font-size: 30pt; margin: 6px 0 4px; letter-spacing: -0.5px; }
h2 { font-size: 15pt; color: #3d2fb0; margin: 22px 0 8px; padding-top: 4px; border-top: 2px solid #ece8ff; break-after: avoid; }
h3.fichier { font-size: 10pt; font-family: 'JetBrains Mono', monospace; color: #3d2fb0; margin: 14px 0 4px; }
.couverture { padding-top: 40mm; break-after: page; }
.sur { color: #5b47e0; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; font-size: 10pt; margin: 0; }
.sous { font-size: 14pt; color: #4a4660; margin: 0 0 6px; }
.meta { color: #777; margin: 0 0 22px; }
.encadre { background: #f4f1ff; border-left: 4px solid #5b47e0; padding: 10px 14px; border-radius: 6px; margin-bottom: 18px; }
.encadre p { margin: 4px 0; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 10px; font-size: 9.5pt; break-inside: avoid; }
th, td { border: 1px solid #ddd8f3; padding: 5px 7px; text-align: left; vertical-align: top; }
th { background: #f4f1ff; }
.grille td:nth-child(n+4), .grille th:nth-child(n+4) { text-align: center; }
.tests td:last-child { text-align: center; color: #1f9d55; font-weight: 700; width: 30px; }
code { font-family: 'JetBrains Mono', monospace; font-size: 8.8pt; background: #f4f1ff; padding: 0 3px; border-radius: 3px; }
pre { font-family: 'JetBrains Mono', monospace; font-size: 7.2pt; line-height: 1.35; background: #faf9ff;
      border: 1px solid #ece8ff; padding: 8px; white-space: pre-wrap; word-break: break-word; }
.note { color: #4a4660; font-size: 9.5pt; background: #fafafa; padding: 6px 10px; border-radius: 6px; }
.schema { width: 100%; margin: 6px 0; }
.annexe { break-before: page; }
ul, ol { padding-left: 20px; } li { margin: 3px 0; }
.etapes li { margin: 5px 0; }
"""

page = f"<!doctype html><html lang='fr'><meta charset='utf-8'><title>GT5 · Moteur des pass</title><style>{STYLE}</style><body>{CORPS}</body></html>"
source = ICI / "GT5-moteur-des-pass.html"
source.write_text(page)
sortie = ICI / "GT5-moteur-des-pass.pdf"
js = f"""
const {{ chromium }} = require('playwright');
(async () => {{
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://{source}'); await p.waitForTimeout(300);
  await p.pdf({{ path: '{sortie}', format: 'A4', printBackground: true, displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#888;font-family:Inter">GT5 · Moteur des pass · page <span class=pageNumber></span> / <span class=totalPages></span></div>',
    margin: {{ top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' }} }});
  await b.close();
}})();
"""
subprocess.run(["node", "-e", js], check=True)
source.unlink()
print(sortie)
