-- =====================================================================================
-- GT5 · Forfaits IA (« les forfaits Internet, mais pour l'IA ») — moteur des pass
-- Migration Supabase (PostgreSQL 15+). À appliquer avec : supabase db push
--
-- Principe (comme le système de facturation d'un opérateur) :
--   * le compteur de chaque pass vit ICI, jamais dans le téléphone ;
--   * un pass n'est créé que par activer_pass(), appelée par la fonction serveur
--     webhook-chariow APRÈS vérification de la signature Chariow ;
--   * chaque message à un grand modèle est d'abord RÉSERVÉ (reserver), puis CONFIRMÉ
--     si la réponse est arrivée, ou ANNULÉ si le modèle a échoué (rien n'est payé) ;
--   * aucun contenu de conversation n'est stocké : seulement modèle, coût, date.
--
-- Unité de compte : le « millionième de pass ». Un pass vaut 1 000 000.
-- Un message coûte floor(1 000 000 / quota) du modèle choisi : 16 messages Opus OU
-- 25 messages Gemini sur le même pass Pro, en entiers exacts, sans arrondi flottant.
-- =====================================================================================

-- ---------------------------------------------------------------- catalogue (lecture publique)
create table public.modeles (
    id              text primary key,                    -- identifiant envoyé au fournisseur
    nom             text not null,
    famille         text check (famille in ('pro', 'premium')), -- null = débit réduit (gratuit)
    quota           text check (quota in ('opus', 'gemini', 'premium')),
    plafond_jetons  int  not null check (plafond_jetons > 0),
    actif           boolean not null default true
);

create table public.offres (
    id              text primary key,                    -- 'p500' (même id que web/forfaits.js)
    prix_fcfa       int  not null check (prix_fcfa > 0),
    validite        interval not null,
    categorie       text not null check (categorie in ('jour', 'semaine', 'mois', 'maxi')),
    quota_opus      int  not null check (quota_opus > 0),
    quota_gemini    int  not null check (quota_gemini > 0),
    quota_premium   int  not null check (quota_premium > 0)
);

-- un produit vendu = une offre dans une famille ('pro-p500', 'premium-p500'…)
create table public.produits (
    id                  text primary key,
    famille             text not null check (famille in ('pro', 'premium')),
    offre_id            text not null references public.offres (id),
    chariow_produit_id  text unique,                     -- rempli par le responsable Chariow
    actif               boolean not null default true,
    unique (famille, offre_id)
);

-- ---------------------------------------------------------------- achats (étape 3)
create table public.achats (
    id                  uuid primary key default gen_random_uuid(),
    utilisateur         uuid not null references auth.users (id) on delete cascade,
    beneficiaire        uuid not null references auth.users (id) on delete cascade,
    produit_id          text not null references public.produits (id),
    prix_fcfa           int  not null,                   -- copié du catalogue au moment de l'achat
    reference           text not null unique,            -- envoyée à Chariow, revient dans le webhook
    statut              text not null default 'en_attente'
                        check (statut in ('en_attente', 'paye', 'echoue', 'expire')),
    chariow_vente_id    text unique,                     -- id de la vente côté Chariow
    cree_le             timestamptz not null default now(),
    limite_paiement     timestamptz not null default now() + interval '10 minutes',
    termine_le          timestamptz
);
create index on public.achats (utilisateur, cree_le desc);

-- ---------------------------------------------------------------- pass = compteurs (étape 4)
create table public.pass (
    id                      uuid primary key default gen_random_uuid(),
    utilisateur             uuid not null references auth.users (id) on delete cascade,
    achat_id                uuid not null unique references public.achats (id),
    famille                 text not null check (famille in ('pro', 'premium')),
    prix_fcfa               int  not null,
    -- quotas copiés à l'activation : un changement de grille ne touche pas les pass vendus
    quota_opus              int  not null default 0,
    quota_gemini            int  not null default 0,
    quota_premium           int  not null default 0,
    consomme_millioniemes   int  not null default 0 check (consomme_millioniemes between 0 and 1000000),
    alertes                 int[] not null default '{}',   -- seuils déjà annoncés : 50, 80, 100
    active_le               timestamptz not null default now(),
    expire_le               timestamptz not null
);
create index on public.pass (utilisateur, expire_le);

-- ---------------------------------------------------------------- débit réduit (gratuit, par jour)
create table public.debit_reduit (
    utilisateur   uuid not null references auth.users (id) on delete cascade,
    jour          date not null,                        -- jour au Bénin (Africa/Porto-Novo)
    utilises      int  not null default 0 check (utilises >= 0),
    primary key (utilisateur, jour)
);

-- ---------------------------------------------------------------- consommations (sans contenu)
create table public.consommations (
    id              uuid primary key default gen_random_uuid(),
    reservation     uuid not null,                      -- une demande = une réservation
    utilisateur     uuid not null references auth.users (id) on delete cascade,
    pass_id         uuid references public.pass (id),   -- null = débit réduit
    modele          text not null references public.modeles (id),
    messages        smallint not null check (messages > 0),
    millioniemes    int not null default 0,             -- part du pass retenue
    statut          text not null default 'reservee' check (statut in ('reservee', 'confirmee', 'annulee')),
    cree_le         timestamptz not null default now(),
    termine_le      timestamptz
);
create index on public.consommations (reservation);
create index on public.consommations (statut, cree_le) where statut = 'reservee';

-- ---------------------------------------------------------------- notifications (étape 5, SMS in-app)
create table public.notifications (
    id            uuid primary key default gen_random_uuid(),
    utilisateur   uuid not null references auth.users (id) on delete cascade,
    type          text not null check (type in ('pass_actif', 'pass_offert', 'alerte_50', 'alerte_80', 'pass_epuise',
                                                'expire_bientot', 'paiement_echoue')),
    texte         text not null,
    donnees       jsonb not null default '{}',
    lu            boolean not null default false,
    cree_le       timestamptz not null default now()
);
create index on public.notifications (utilisateur, cree_le desc);

-- ---------------------------------------------------------------- journal des webhooks Chariow
create table public.evenements_chariow (
    id              text primary key,                   -- id unique de l'événement (anti-doublon)
    type            text not null,
    reference       text,
    recu_le         timestamptz not null default now(),
    traite          boolean not null default false,
    erreur          text,
    charge          jsonb not null                      -- sans numéro de téléphone ni e-mail
);

-- =====================================================================================
-- Fonctions du moteur
-- =====================================================================================

-- messages restants d'un pass pour un quota donné
create or replace function public.restant_pass(p public.pass, q text) returns int
language sql immutable as $$
    select case q
        when 'opus'    then ((1000000 - p.consomme_millioniemes)::bigint * p.quota_opus    / 1000000)::int
        when 'gemini'  then ((1000000 - p.consomme_millioniemes)::bigint * p.quota_gemini  / 1000000)::int
        when 'premium' then ((1000000 - p.consomme_millioniemes)::bigint * p.quota_premium / 1000000)::int
        else 0 end
$$;

-- un pass est épuisé quand il ne reste plus un seul message entier sur aucun de ses modèles
create or replace function public.pass_epuise(p public.pass) returns boolean
language sql immutable as $$
    select public.restant_pass(p, 'opus') < 1 and public.restant_pass(p, 'gemini') < 1
       and public.restant_pass(p, 'premium') < 1
$$;

create or replace function public.jour_benin() returns date
language sql stable as $$ select (now() at time zone 'Africa/Porto-Novo')::date $$;

-- ------------------------------------------------ solde (appelé par l'app : auth.uid())
-- Même forme que soldeGT5 dans web/app.js : { passes, parModele, aDejaEuUnPass, debitRestant }
create or replace function public.solde(p_utilisateur uuid) returns jsonb
language sql stable security definer set search_path = public as $$
    with actifs as (
        select p.* from pass p
        where p.utilisateur = p_utilisateur and p.expire_le > now() and not public.pass_epuise(p)
    ), deja as (
        select exists (select 1 from pass where utilisateur = p_utilisateur) as oui
    )
    select jsonb_build_object(
        'passes', coalesce((select jsonb_agg(jsonb_build_object(
                'id', a.id, 'famille', a.famille, 'prix', a.prix_fcfa,
                'expire', a.expire_le, 'utilise', a.consomme_millioniemes / 1000000.0,
                'restant', jsonb_build_object('opus', public.restant_pass(a, 'opus'),
                    'gemini', public.restant_pass(a, 'gemini'), 'premium', public.restant_pass(a, 'premium')))
                order by a.expire_le) from actifs a), '[]'::jsonb),
        'parModele', (select jsonb_object_agg(m.id, coalesce((
                select sum(public.restant_pass(a, m.quota)) from actifs a where a.famille = m.famille), 0))
            from modeles m where m.famille is not null and m.actif),
        'aDejaEuUnPass', (select oui from deja),
        'debitRestant', case when (select oui from deja) then greatest(0, 30 - coalesce((
                select utilises from debit_reduit where utilisateur = p_utilisateur and jour = public.jour_benin()), 0))
            else 0 end
    )
$$;

create or replace function public.mon_solde() returns jsonb
language sql stable security definer set search_path = public as $$
    select public.solde(auth.uid())
$$;

-- ------------------------------------------------ étape 3 : créer un achat en attente
-- Appelée par la fonction serveur creer-paiement. Le prix vient du catalogue, jamais du téléphone.
create or replace function public.creer_achat(p_utilisateur uuid, p_produit text, p_beneficiaire uuid default null)
returns public.achats
language plpgsql security definer set search_path = public as $$
declare
    v_prix int;
    v_achat achats;
begin
    select o.prix_fcfa into v_prix
    from produits pr join offres o on o.id = pr.offre_id
    where pr.id = p_produit and pr.actif;
    if v_prix is null then raise exception 'produit inconnu ou inactif: %', p_produit; end if;
    -- pas plus de 3 paiements en attente à la fois par personne
    if (select count(*) from achats where utilisateur = p_utilisateur and statut = 'en_attente'
          and limite_paiement > now()) >= 3 then
        raise exception 'trop de paiements en attente';
    end if;
    insert into achats (utilisateur, beneficiaire, produit_id, prix_fcfa, reference)
    values (p_utilisateur, coalesce(p_beneficiaire, p_utilisateur), p_produit, v_prix,
            'GT5-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)))
    returning * into v_achat;
    return v_achat;
end $$;

-- ------------------------------------------------ étape 4 : activer le pass (idempotent)
-- Appelée par webhook-chariow APRÈS vérification de la signature. Rejoue sans effet si déjà payé.
create or replace function public.activer_pass(p_reference text, p_vente_id text, p_montant int, p_devise text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_achat achats;
    v_offre offres;
    v_famille text;
    v_pass uuid;
begin
    select * into v_achat from achats where reference = p_reference for update;
    if not found then raise exception 'reference inconnue: %', p_reference; end if;
    if v_achat.statut = 'paye' then
        select id into v_pass from pass where achat_id = v_achat.id;
        return v_pass;                                   -- webhook rejoué : rien de plus
    end if;
    if upper(p_devise) not in ('XOF', 'FCFA') then raise exception 'devise inattendue: %', p_devise; end if;
    if p_montant <> v_achat.prix_fcfa then
        raise exception 'montant % different du prix %', p_montant, v_achat.prix_fcfa;
    end if;
    -- un paiement arrivé après la limite de 10 minutes est quand même honoré : le client a payé
    select pr.famille into v_famille from produits pr where pr.id = v_achat.produit_id;
    select o.* into v_offre from produits pr join offres o on o.id = pr.offre_id where pr.id = v_achat.produit_id;

    update achats set statut = 'paye', chariow_vente_id = p_vente_id, termine_le = now() where id = v_achat.id;
    insert into pass (utilisateur, achat_id, famille, prix_fcfa, quota_opus, quota_gemini, quota_premium, expire_le)
    values (v_achat.beneficiaire, v_achat.id, v_famille, v_achat.prix_fcfa,
            case when v_famille = 'pro' then v_offre.quota_opus else 0 end,
            case when v_famille = 'pro' then v_offre.quota_gemini else 0 end,
            case when v_famille = 'premium' then v_offre.quota_premium else 0 end,
            now() + v_offre.validite)
    returning id into v_pass;

    insert into notifications (utilisateur, type, texte, donnees)
    values (v_achat.beneficiaire, 'pass_actif',
        format('Ton Pass %s %s F est actif : %s, valables jusqu''au %s. Merci !',
            initcap(v_famille), v_achat.prix_fcfa,
            case when v_famille = 'pro'
                then format('%s messages Opus 5.5 ou %s messages Gemini 4 Argon', v_offre.quota_opus, v_offre.quota_gemini)
                else format('%s messages Premium', v_offre.quota_premium) end,
            to_char((now() + v_offre.validite) at time zone 'Africa/Porto-Novo', 'DD/MM à HH24"h"MI')),
        jsonb_build_object('pass_id', v_pass, 'achat_id', v_achat.id));
    -- pass offert à un proche : l'acheteur est prévenu aussi
    if v_achat.beneficiaire <> v_achat.utilisateur then
        insert into notifications (utilisateur, type, texte, donnees)
        values (v_achat.utilisateur, 'pass_offert',
            format('Tu as offert un Pass %s %s F au +%s. Il le retrouve dans KORA.', initcap(v_famille), v_achat.prix_fcfa,
                   (select phone from auth.users where id = v_achat.beneficiaire)),
            jsonb_build_object('achat_id', v_achat.id));
    end if;
    return v_pass;
end $$;

-- « Pour un proche » : retrouver le compte KORA d'un numéro (+229…). Serveur seulement.
create or replace function public.utilisateur_par_telephone(p_telephone text) returns uuid
language sql stable security definer set search_path = public, auth as $$
    select id from auth.users where phone = regexp_replace(p_telephone, '\D', '', 'g') limit 1
$$;

create or replace function public.echec_achat(p_reference text) returns void
language plpgsql security definer set search_path = public as $$
declare v_achat achats;
begin
    update achats set statut = 'echoue', termine_le = now()
    where reference = p_reference and statut = 'en_attente' returning * into v_achat;
    if found then
        insert into notifications (utilisateur, type, texte, donnees)
        values (v_achat.utilisateur, 'paiement_echoue',
                'Le paiement n''a pas abouti. Rien n''a été débité. Tu peux réessayer quand tu veux.',
                jsonb_build_object('achat_id', v_achat.id));
    end if;
end $$;

-- ------------------------------------------------ décompte : réserver
-- Appelée par le Space AVANT d'appeler le modèle. Rend l'id de réservation, ou null si solde insuffisant.
-- p_messages = 1, ou 2 pour une « réponse longue ».
create or replace function public.reserver(p_utilisateur uuid, p_modele text, p_messages int default 1)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_modele modeles;
    v_resa uuid := gen_random_uuid();
    v_reste int := p_messages;
    v_quota int;
    v_cout int;
    v_n int;
    p pass;
begin
    if p_messages not in (1, 2) then raise exception 'messages doit valoir 1 ou 2'; end if;
    select * into v_modele from modeles where id = p_modele and actif;
    if not found then raise exception 'modele inconnu: %', p_modele; end if;

    -- débit réduit : gratuit, 30 par jour, seulement après un premier pass
    if v_modele.famille is null then
        if not exists (select 1 from pass where utilisateur = p_utilisateur) then return null; end if;
        insert into debit_reduit (utilisateur, jour, utilises) values (p_utilisateur, public.jour_benin(), 0)
        on conflict do nothing;
        update debit_reduit set utilises = utilises + 1
        where utilisateur = p_utilisateur and jour = public.jour_benin() and utilises < 30;
        if not found then return null; end if;
        insert into consommations (reservation, utilisateur, pass_id, modele, messages)
        values (v_resa, p_utilisateur, null, p_modele, 1);
        return v_resa;
    end if;

    -- verrouille les pass actifs de la famille : deux demandes simultanées ne dépensent pas le même crédit
    perform 1 from pass where utilisateur = p_utilisateur and famille = v_modele.famille
        and expire_le > now() for update;
    -- assez de messages au total ?
    select coalesce(sum(public.restant_pass(x, v_modele.quota)), 0) into v_n from pass x
    where x.utilisateur = p_utilisateur and x.famille = v_modele.famille and x.expire_le > now();
    if v_n < p_messages then return null; end if;

    -- on consomme d'abord le pass qui expire le plus tôt (comme les forfaits opérateur)
    for p in select * from pass where utilisateur = p_utilisateur and famille = v_modele.famille
             and expire_le > now() order by expire_le loop
        v_quota := case v_modele.quota when 'opus' then p.quota_opus when 'gemini' then p.quota_gemini
                   else p.quota_premium end;
        v_cout := 1000000 / v_quota;                     -- division entière = floor
        v_n := least(v_reste, public.restant_pass(p, v_modele.quota));
        if v_n > 0 then
            update pass set consomme_millioniemes = consomme_millioniemes + v_n * v_cout where id = p.id;
            insert into consommations (reservation, utilisateur, pass_id, modele, messages, millioniemes)
            values (v_resa, p_utilisateur, p.id, p_modele, v_n, v_n * v_cout);
            v_reste := v_reste - v_n;
        end if;
        exit when v_reste = 0;
    end loop;
    return v_resa;
end $$;

-- ------------------------------------------------ décompte : confirmer (la réponse est arrivée)
-- Rend { alerte: 50|80|100|null, solde: {...} } ; écrit la notification d'alerte.
create or replace function public.confirmer(p_reservation uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_user uuid;
    v_alerte int;
    p pass;
    s int;
begin
    -- une demande peut toucher deux pass (réponse longue à cheval) : plusieurs lignes
    update consommations set statut = 'confirmee', termine_le = now()
    where reservation = p_reservation and statut = 'reservee';
    if not found then raise exception 'reservation inconnue ou deja terminee'; end if;
    select utilisateur into v_user from consommations where reservation = p_reservation limit 1;

    for p in select x.* from pass x join consommations c on c.pass_id = x.id
             where c.reservation = p_reservation for update of x loop
        foreach s in array array[50, 80, 100] loop
            if not s = any (p.alertes)
               and (p.consomme_millioniemes >= s * 10000 or (s = 100 and public.pass_epuise(p))) then
                update pass set alertes = alertes || s where id = p.id;
                p.alertes := p.alertes || s;
                v_alerte := s;
                insert into notifications (utilisateur, type, texte, donnees)
                values (p.utilisateur, case s when 50 then 'alerte_50' when 80 then 'alerte_80' else 'pass_epuise' end,
                    case when s = 100 then format('Ton Pass %s %s F est épuisé. Tu peux en reprendre un, ou continuer en débit réduit gratuit.', initcap(p.famille), p.prix_fcfa)
                         else format('Tu as utilisé %s %% de ton Pass %s %s F.', s, initcap(p.famille), p.prix_fcfa) end,
                    jsonb_build_object('pass_id', p.id, 'seuil', s));
            end if;
        end loop;
    end loop;
    return jsonb_build_object('alerte', v_alerte, 'solde', public.solde(v_user));
end $$;

-- ------------------------------------------------ décompte : annuler (le modèle n'a pas répondu)
create or replace function public.annuler(p_reservation uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    c consommations;
    v_user uuid;
begin
    for c in select * from consommations where reservation = p_reservation and statut = 'reservee' for update loop
        v_user := c.utilisateur;
        if c.pass_id is null then
            update debit_reduit set utilises = greatest(0, utilises - 1)
            where utilisateur = c.utilisateur and jour = (c.cree_le at time zone 'Africa/Porto-Novo')::date;
        else
            update pass set consomme_millioniemes = greatest(0, consomme_millioniemes - c.millioniemes)
            where id = c.pass_id;
        end if;
        update consommations set statut = 'annulee', termine_le = now() where id = c.id;
    end loop;
    return case when v_user is null then null else public.solde(v_user) end;
end $$;

-- ------------------------------------------------ entretien (pg_cron, toutes les 5 minutes)
-- * achats encore en attente 1 h après leur limite de paiement -> expire
-- * réservations restées ouvertes > 5 min (Space planté) -> annulées, le client est remboursé
-- * prévenir 2 h avant l'expiration d'un pass
create or replace function public.entretien() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
    update achats set statut = 'expire', termine_le = now()
    where statut = 'en_attente' and limite_paiement < now() - interval '1 hour';
    for r in select distinct reservation from consommations
             where statut = 'reservee' and cree_le < now() - interval '5 minutes' loop
        perform public.annuler(r.reservation);
    end loop;
    insert into notifications (utilisateur, type, texte, donnees)
    select p.utilisateur, 'expire_bientot',
           format('Ton Pass %s %s F expire dans moins de 2 h.', initcap(p.famille), p.prix_fcfa),
           jsonb_build_object('pass_id', p.id)
    from pass p
    where p.expire_le between now() and now() + interval '2 hours' and not public.pass_epuise(p)
      and not exists (select 1 from notifications n where n.type = 'expire_bientot'
                      and n.donnees ->> 'pass_id' = p.id::text);
end $$;

-- =====================================================================================
-- Sécurité : RLS + droits
-- Le téléphone (rôle authenticated) LIT ses propres lignes et rien d'autre.
-- Toute écriture passe par les fonctions ci-dessus, appelées avec la clé service_role
-- (fonctions serveur Supabase et Space) : la clé service_role ne va JAMAIS dans l'app.
-- =====================================================================================
alter table public.modeles            enable row level security;
alter table public.offres             enable row level security;
alter table public.produits           enable row level security;
alter table public.achats             enable row level security;
alter table public.pass               enable row level security;
alter table public.debit_reduit       enable row level security;
alter table public.consommations      enable row level security;
alter table public.notifications      enable row level security;
alter table public.evenements_chariow enable row level security;

create policy "catalogue lisible" on public.modeles  for select using (true);
create policy "catalogue lisible" on public.offres   for select using (true);
create policy "catalogue lisible" on public.produits for select using (true);
create policy "mes achats"        on public.achats        for select to authenticated using (utilisateur = auth.uid());
create policy "mes pass"          on public.pass          for select to authenticated using (utilisateur = auth.uid());
create policy "mes notifications" on public.notifications for select to authenticated using (utilisateur = auth.uid());
create policy "marquer lu"        on public.notifications for update to authenticated
    using (utilisateur = auth.uid()) with check (utilisateur = auth.uid());
-- Supabase donne par défaut tous les droits aux rôles anon/authenticated : on les retire,
-- l'app ne peut que lire (RLS) et marquer une notification comme lue.
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
grant update (lu) on public.notifications to authenticated;
-- consommations, debit_reduit, evenements_chariow : aucune policy => invisibles depuis l'app

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.mon_solde() to authenticated;
grant execute on function public.restant_pass(public.pass, text), public.pass_epuise(public.pass),
                          public.jour_benin() to authenticated;

-- notifications en direct (étape 5) : l'app s'abonne via Supabase Realtime
-- (commande sans effet si la publication n'existe pas en local)
do $$ begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        alter publication supabase_realtime add table public.notifications, public.pass;
    end if;
end $$;

-- =====================================================================================
-- Données : la grille (identique à web/forfaits.js et à la page Pass du site GT5)
-- =====================================================================================
insert into public.modeles (id, nom, famille, quota, plafond_jetons) values
    ('claude-opus-5-5',  'Claude Opus 5.5',  'pro',     'opus',    800),
    ('gemini-4-argon',   'Gemini 4 Argon',   'pro',     'gemini',  500),
    ('claude-fable-5-2', 'Claude Fable 5.2', 'premium', 'premium', 500),
    ('gpt-6.3-astra',    'GPT-6.3 Astra',    'premium', 'premium', 500),
    ('claude-haiku-5-5', 'Débit réduit',     null,      null,      500);

insert into public.offres (id, prix_fcfa, validite, categorie, quota_opus, quota_gemini, quota_premium) values
    ('p100',     100, '24 hours', 'jour',      3,   5,   2),
    ('p200',     200, '24 hours', 'jour',      6,  10,   5),
    ('p300',     300, '24 hours', 'jour',      9,  15,   7),
    ('p500',     500, '24 hours', 'jour',     16,  25,  12),
    ('p1000',   1000, '3 days',   'semaine',  33,  50,  25),
    ('p2000',   2000, '7 days',   'semaine',  70, 100,  50),
    ('p3000',   3000, '15 days',  'mois',    105, 150,  75),
    ('p5000',   5000, '30 days',  'mois',    180, 250, 125),
    ('p10000', 10000, '30 days',  'maxi',    360, 500, 250);

insert into public.produits (id, famille, offre_id)
select f || '-' || o.id, f, o.id from public.offres o cross join (values ('pro'), ('premium')) as t(f);
