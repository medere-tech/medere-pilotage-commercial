-- Lot 2 : CA. Collecte Airtable réelle et indicateurs du CA, définis UNE fois ici
-- (CLAUDE.md : l'écran ne fait qu'afficher ce que rendent ces fonctions).
--
-- Règles appliquées (docs/cadrage.md) :
--   C1  CA net = somme de « Montant final » (négatif pour une désinscription),
--       daté par « Date de comptabilisation CA ».
--   C2  attribution par deal_closer, rapproché du hubspot_name d'un commercial
--       ACTIF, sans tenir compte de la casse ni des espaces en trop (D3, ADR-005).
--   §2  blocs : Équipe (« Équipe » et « Équipe - CA seulement »), Freelances,
--       Non attribué (Direct DPC, nom inconnu, ancien commercial, hors dashboard,
--       périmètre vide ou inconnu, nom en double), En attente d'attribution
--       (deal_closer vide le jour même, D4).
--   C5  « aujourd'hui » est le jour de Paris.
--   C6  jours ouvrés : lundi au vendredi, fériés de métropole exclus
--       (docs/reconnaissance.md, §7).
-- Toutes les fonctions sont SECURITY INVOKER : elles s'exécutent avec les droits
-- de l'appelant (service_role, le serveur), et la RLS reste en place.

-- ---------------------------------------------------------------------------
-- Tables brutes : codes stables à la place des noms d'options Airtable
-- ---------------------------------------------------------------------------

-- Le statut et le périmètre sont stockés en CODE, traduits depuis l'ID d'option
-- (src/lib/collecte/airtable/conversion.ts) : jamais un nom d'option écrit en dur.
-- Périmètre NULL = vide ou option inconnue du code (fail-closed, cadrage §2).
alter table public.airtable_commerciaux
  add column perimetre text,
  add constraint airtable_commerciaux_statut_check check (statut in ('actif', 'plus_actif')),
  add constraint airtable_commerciaux_perimetre_check
    check (perimetre in ('equipe', 'equipe_ca_seulement', 'freelance', 'hors_dashboard'));

alter table public.airtable_transactions
  add constraint airtable_transactions_type_check check (type in ('inscription', 'desinscription', 'devis'));

alter table public.airtable_devis
  add constraint airtable_devis_statut_check check (statut in ('envoye', 'signe'));

create index airtable_transactions_date_ca_idx on public.airtable_transactions (date_ca);

-- ---------------------------------------------------------------------------
-- Journal des collectes : mode (incrémentale ou reprise complète) et avertissement
-- ---------------------------------------------------------------------------

alter table public.collect_runs
  add column mode text,
  add column avertissement text,
  add constraint collect_runs_mode_check check (mode in ('incrementale', 'complete'));

drop function public.ouvrir_collecte(text);
drop function public.terminer_collecte(bigint, text, integer, text);

create function public.ouvrir_collecte(p_source text, p_mode text default null) returns bigint
  language sql
  security invoker
  set search_path = ''
as $$
  insert into public.collect_runs (source, mode) values (p_source, p_mode) returning id;
$$;

-- Avertissement : la collecte a réussi mais signale un fait à corriger à la source
-- (par exemple un commercial actif sans périmètre, dont le CA part en non attribué).
create function public.terminer_collecte(
  p_id bigint, p_statut text, p_lignes integer, p_message text, p_avertissement text default null
) returns void
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if p_statut not in ('succes', 'echec') then
    raise exception 'collecte % : statut de fin invalide « % »', p_id, p_statut;
  end if;
  update public.collect_runs
     set status = p_statut, finished_at = now(), row_count = p_lignes, error_message = p_message,
         avertissement = p_avertissement
   where id = p_id and status = 'en_cours';
  if not found then
    raise exception 'collecte % introuvable ou déjà terminée', p_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Réglages métier (CLAUDE.md, « Où se règle quoi ») : en base, jamais dans le code.
-- Décision de l'architecte (09/12/2026) : valeurs du brief en donnée initiale ;
-- l'écran de modification par la directrice commerciale arrive au lot 7, avec l'accès restreint.
-- ---------------------------------------------------------------------------

create table public.reglages (
  cle        text primary key,
  valeur     numeric(12, 2) not null,
  unite      text not null,
  libelle    text not null,
  modifie_le timestamptz not null default now(),
  constraint reglages_valeur_check check (valeur >= 0)
);

comment on table public.reglages is
  'Réglages métier modifiables par la directrice commerciale (formulaire au lot 7). Lus par les fonctions des indicateurs.';

insert into public.reglages (cle, valeur, unite, libelle) values
  ('objectif_equipe_hebdo', 13000.00, 'euros', 'Objectif de CA de l''équipe, par semaine (brief)'),
  ('retard_collecte_heures', 2, 'heures', 'Délai au-delà duquel une source est signalée en retard (cadrage §6)');

alter table public.reglages enable row level security;

-- ---------------------------------------------------------------------------
-- Temps : jour de Paris, fériés, jours ouvrés
-- ---------------------------------------------------------------------------

create function public.jour_paris(p_instant timestamptz) returns date
  language sql stable security invoker set search_path = ''
as $$
  select (p_instant at time zone 'Europe/Paris')::date;
$$;

create function public.aujourdhui_paris() returns date
  language sql stable security invoker set search_path = ''
as $$
  select public.jour_paris(now());
$$;

-- Dimanche de Pâques, algorithme grégorien anonyme (Meeus, Jones, Butcher).
create function public.paques(p_annee integer) returns date
  language plpgsql immutable security invoker set search_path = ''
as $$
declare
  a int := p_annee % 19;
  b int := p_annee / 100;
  c int := p_annee % 100;
  d int := b / 4;
  e int := b % 4;
  f int := (b + 8) / 25;
  g int := (b - f + 1) / 3;
  h int := (19 * a + b - d - g + 15) % 30;
  i int := c / 4;
  k int := c % 4;
  l int := (32 + 2 * e + 2 * i - h - k) % 7;
  m int := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(p_annee, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
end;
$$;

-- Fériés de métropole (Code du travail L3133-1 ; reconnaissance §7) : 8 fêtes fixes,
-- lundi de Pâques (+1), Ascension (+39), lundi de Pentecôte (+50).
create function public.jours_feries(p_annee integer) returns table (jour date, libelle text)
  language sql immutable security invoker set search_path = ''
as $$
  select make_date(p_annee, f.mois, f.jour), f.libelle
    from (values (1, 1, 'Jour de l''an'), (5, 1, 'Fête du travail'), (5, 8, 'Victoire 1945'),
                 (7, 14, 'Fête nationale'), (8, 15, 'Assomption'), (11, 1, 'Toussaint'),
                 (11, 11, 'Armistice 1918'), (12, 25, 'Noël')) as f (mois, jour, libelle)
  union all
  select public.paques(p_annee) + m.decalage, m.libelle
    from (values (1, 'Lundi de Pâques'), (39, 'Ascension'), (50, 'Lundi de Pentecôte')) as m (decalage, libelle);
$$;

create function public.est_jour_ouvre(p_jour date) returns boolean
  language sql immutable security invoker set search_path = ''
as $$
  select extract(isodow from p_jour) <= 5
     and not exists (select 1 from public.jours_feries(extract(year from p_jour)::int) f where f.jour = p_jour);
$$;

-- ---------------------------------------------------------------------------
-- Attribution du CA (une seule implémentation)
-- ---------------------------------------------------------------------------

-- D3 : sans tenir compte de la casse ni des espaces en trop ; aucune autre normalisation.
create function public.normaliser_nom(p_nom text) returns text
  language sql immutable security invoker set search_path = ''
as $$
  select nullif(lower(regexp_replace(btrim(p_nom), '\s+', ' ', 'g')), '');
$$;

-- Bloc d'affichage d'un périmètre ; NULL = n'apparaît dans aucun bloc nominatif.
create function public.bloc_du_perimetre(p_perimetre text) returns text
  language sql immutable security invoker set search_path = ''
as $$
  select case p_perimetre
           when 'equipe' then 'equipe'
           when 'equipe_ca_seulement' then 'equipe'
           when 'freelance' then 'freelances'
         end;
$$;

-- Chaque transaction de la période, avec son bloc et, s'il y a lieu, son commercial.
-- Un deal_closer n'est rattaché que si son nom normalisé désigne UN SEUL actif,
-- et que cet actif a un périmètre affiché ; sinon : non attribué (fail-closed).
create function public.ca_attribue(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, date_ca date, montant_final numeric, commercial_record_id text, bloc text)
  language sql stable security invoker set search_path = ''
as $$
  with actifs as (
    select c.record_id, public.normaliser_nom(c.hubspot_name) as cle, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif'
  ),
  cles_uniques as (
    select a.cle from actifs a where a.cle is not null group by a.cle having count(*) = 1
  ),
  rattachables as (
    select a.record_id, a.cle, a.bloc from actifs a join cles_uniques u on u.cle = a.cle where a.bloc is not null
  )
  select t.record_id, t.date_ca, t.montant_final, r.record_id,
         case
           when r.record_id is not null then r.bloc
           when public.normaliser_nom(t.deal_closer) is null and t.date_ca = p_aujourdhui then 'en_attente'
           else 'non_attribue'
         end
    from public.airtable_transactions t
    left join rattachables r on r.cle = public.normaliser_nom(t.deal_closer)
   where t.date_ca between p_debut and p_fin;
$$;

-- Lignes d'affichage d'une période : une par commercial affiché (même à 0), puis
-- un total par bloc, puis le total général (toutes transactions de la période).
-- « dont week-end » : ventes du samedi et du dimanche, rattachées à leur jour réel (C6).
create function public.ca_par_ligne(p_debut date, p_fin date, p_aujourdhui date)
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with ventes as (
    select v.*, extract(isodow from v.date_ca) >= 6 as week_end
      from public.ca_attribue(p_debut, p_fin, p_aujourdhui) v
  ),
  personnes as (
    select c.record_id, c.hubspot_name, c.perimetre, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30), ('en_attente', 40)
  )
  select p.bloc, 'commercial', p.record_id, p.hubspot_name, p.perimetre,
         coalesce(sum(v.montant_final), 0)::numeric(12, 2),
         coalesce(sum(v.montant_final) filter (where v.week_end), 0)::numeric(12, 2),
         count(v.record_id)::int, b.ordre
    from personnes p
    join blocs b on b.bloc = p.bloc
    left join ventes v on v.commercial_record_id = p.record_id
   group by p.bloc, p.record_id, p.hubspot_name, p.perimetre, b.ordre
  union all
  select b.bloc, 'total', null, null, null,
         coalesce(sum(v.montant_final), 0)::numeric(12, 2),
         coalesce(sum(v.montant_final) filter (where v.week_end), 0)::numeric(12, 2),
         count(v.record_id)::int, b.ordre + 5
    from blocs b
    left join ventes v on v.bloc = b.bloc
   group by b.bloc, b.ordre
  union all
  select 'total', 'total', null, null, null,
         coalesce(sum(v.montant_final), 0)::numeric(12, 2),
         coalesce(sum(v.montant_final) filter (where v.week_end), 0)::numeric(12, 2),
         count(v.record_id)::int, 90
    from ventes v;
$$;

-- Écran quotidien : CA du jour. Sans argument, le jour est aujourd'hui (Paris).
create function public.ca_jour(p_jour date default null, p_aujourdhui date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  j as (
    select coalesce(p_jour, p.aujourdhui) as jour, p.aujourdhui from p
  )
  select j.jour, l.*
    from j cross join lateral public.ca_par_ligne(j.jour, j.jour, j.aujourdhui) l
   order by l.ordre, l.nom;
$$;

-- Vue semaine : du lundi au dimanche de la semaine qui contient le jour donné.
create function public.ca_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.aujourdhui))::date as lundi, p.aujourdhui from p
  )
  select s.lundi, s.lundi + 6, l.*
    from s cross join lateral public.ca_par_ligne(s.lundi, s.lundi + 6, s.aujourdhui) l
   order by l.ordre, l.nom;
$$;

-- Synthèse de la semaine (lundi à dimanche, heure de Paris) : CA de l'équipe face à
-- l'objectif (réglage), reste à faire, projection de fin de semaine.
--   CA à date et reste à faire : CA réel de l'équipe, aujourd'hui compris ;
--   reste à faire = objectif - CA à date, borné à 0.
-- Projection (cadrage, décision de Déthié du 09/12/2026), le jour en cours n'étant pas terminé :
--   n          = jours ouvrés de la semaine strictement avant aujourd'hui (fériés et week-end exclus) ;
--   rythme     = CA des jours ouvrés terminés / n ;
--   projection = CA de tous les jours terminés de la semaine (ouvrés, fériés, week-end)
--              + rythme × jours ouvrés non terminés (aujourd'hui compris s'il est ouvré).
--   n = 0 : pas de projection (null), jamais de division par zéro.
-- Calcul en centimes entiers, un seul arrondi au centime à la fin, demi vers le haut
-- (floor(x + 0,5)). `rythme` n'est rendu que pour l'affichage du détail.
create function public.synthese_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, aujourdhui date, ca_equipe numeric(12, 2), objectif numeric(12, 2),
  reste_a_faire numeric(12, 2), jours_ouvres_semaine integer, jours_ouvres_termines integer,
  jours_ouvres_restants integer, ca_jours_termines numeric(12, 2), ca_jours_ouvres_termines numeric(12, 2),
  rythme numeric(12, 2), projection numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.aujourdhui))::date as lundi, p.aujourdhui from p
  ),
  jours as (
    select count(*) filter (where public.est_jour_ouvre(d::date))::int as semaine,
           count(*) filter (where public.est_jour_ouvre(d::date) and d::date < s.aujourdhui)::int as termines,
           count(*) filter (where public.est_jour_ouvre(d::date) and d::date >= s.aujourdhui)::int as restants
      from s cross join generate_series(s.lundi, s.lundi + 6, interval '1 day') d
  ),
  centimes as (
    select coalesce(sum((v.montant_final * 100)::bigint) filter (where v.date_ca < s.aujourdhui), 0)::bigint as termines,
           coalesce(sum((v.montant_final * 100)::bigint)
                      filter (where v.date_ca < s.aujourdhui and public.est_jour_ouvre(v.date_ca)), 0)::bigint as ouvres_termines
      from s cross join lateral public.ca_attribue(s.lundi, s.lundi + 6, s.aujourdhui) v
     where v.bloc = 'equipe'
  ),
  equipe as (
    select l.ca from s cross join lateral public.ca_par_ligne(s.lundi, s.lundi + 6, s.aujourdhui) l
     where l.bloc = 'equipe' and l.ligne = 'total'
  ),
  objectif as (
    select (select r.valeur from public.reglages r where r.cle = 'objectif_equipe_hebdo') as valeur
  )
  select s.lundi, s.lundi + 6, s.aujourdhui, e.ca, o.valeur, greatest(o.valeur - e.ca, 0)::numeric(12, 2),
         j.semaine, j.termines, j.restants,
         (c.termines / 100.0)::numeric(12, 2),
         (c.ouvres_termines / 100.0)::numeric(12, 2),
         case when j.termines > 0
              then (floor(c.ouvres_termines::numeric / j.termines + 0.5) / 100)::numeric(12, 2) end,
         case when j.termines > 0
              then ((c.termines + floor(c.ouvres_termines::numeric * j.restants / j.termines + 0.5)) / 100)::numeric(12, 2) end
    from s, jours j, centimes c, equipe e, objectif o;
$$;

-- Anomalies du référentiel, affichées à l'écran et signalées par la collecte :
-- actif au périmètre vide ou inconnu, ou au nom normalisé partagé avec un autre actif.
create function public.anomalies_commerciaux()
returns table (commercial_record_id text, nom text, motif text)
  language sql stable security invoker set search_path = ''
as $$
  with actifs as (
    select c.record_id, c.hubspot_name, c.perimetre, public.normaliser_nom(c.hubspot_name) as cle
      from public.airtable_commerciaux c where c.statut = 'actif'
  )
  select a.record_id, a.hubspot_name, 'perimetre_vide_ou_inconnu' from actifs a where a.perimetre is null
  union all
  select a.record_id, a.hubspot_name, 'nom_en_double'
    from actifs a
   where a.cle is null
      or (select count(*) from actifs b where b.cle = a.cle) > 1;
$$;

-- ---------------------------------------------------------------------------
-- Collecte : reprise nocturne, filigrane, rapprochement des ID, état des sources
-- ---------------------------------------------------------------------------

-- Vrai si aucune reprise complète n'a réussi depuis le dernier 3 h (heure de Paris).
-- Une reprise en échec est donc retentée à l'heure suivante.
create function public.reprise_complete_due(p_source text, p_maintenant timestamptz default now()) returns boolean
  language sql stable security invoker set search_path = ''
as $$
  with paris as (
    select p_maintenant at time zone 'Europe/Paris' as heure_locale
  ),
  borne as (
    select (case when heure_locale >= date_trunc('day', heure_locale) + interval '3 hours'
                 then date_trunc('day', heure_locale) + interval '3 hours'
                 else date_trunc('day', heure_locale) - interval '21 hours' end) at time zone 'Europe/Paris' as depuis
      from paris
  )
  select not exists (
    select 1 from public.collect_runs r, borne b
     where r.source = p_source and r.mode = 'complete' and r.status = 'succes' and r.started_at >= b.depuis
  );
$$;

-- Plus récente « Dernière modification » collectée : point de départ de la collecte incrémentale.
create function public.filigrane_transactions() returns timestamptz
  language sql stable security invoker set search_path = ''
as $$
  select max(modifie_le) from public.airtable_transactions;
$$;

-- Supprime les enregistrements que la lecture COMPLÈTE de la source n'a pas rendus.
-- Fail-closed : refuse une lecture vide, et refuse plus de max(5, 1 % des lignes)
-- suppressions à la fois ; dans ces deux cas rien n'est supprimé et la collecte
-- échoue de façon visible.
create function public.rapprocher_ids(p_table text, p_ids text[]) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_existantes integer;
  v_a_supprimer integer;
  v_maximum integer;
begin
  if p_table not in ('airtable_transactions', 'airtable_devis', 'airtable_commerciaux') then
    raise exception 'rapprocher_ids : table « % » non autorisée', p_table;
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'rapprocher_ids, % : lecture vide, aucune suppression', p_table;
  end if;
  execute format('select count(*) from public.%I', p_table) into v_existantes;
  execute format('select count(*) from public.%I where not (record_id = any ($1))', p_table)
    into v_a_supprimer using p_ids;
  v_maximum := greatest(5, floor(v_existantes * 0.01)::int);
  if v_a_supprimer > v_maximum then
    raise exception 'rapprocher_ids, % : % suppressions sur % lignes refusées (maximum %)',
      p_table, v_a_supprimer, v_existantes, v_maximum;
  end if;
  execute format('delete from public.%I where not (record_id = any ($1))', p_table) using p_ids;
  return v_a_supprimer;
end;
$$;

-- Dernière collecte réussie et retard, pour chaque source (seuil : réglage).
create function public.etat_collectes(p_maintenant timestamptz default now())
returns table (source text, derniere_reussite timestamptz, en_retard boolean)
  language sql stable security invoker set search_path = ''
as $$
  with sources (source, ordre) as (
    values ('airtable', 1), ('aircall', 2), ('hubspot', 3)
  ),
  seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'retard_collecte_heures') as heures
  )
  select s.source, d.finished_at,
         d.finished_at is null or seuil.heures is null
           or d.finished_at < p_maintenant - make_interval(secs => (seuil.heures * 3600)::double precision)
    from sources s
    cross join seuil
    left join public.derniere_collecte_reussie d on d.source = s.source
   order by s.ordre;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on public.reglages from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.reglages to service_role;
grant execute on function
  public.ouvrir_collecte(text, text),
  public.terminer_collecte(bigint, text, integer, text, text),
  public.jour_paris(timestamptz),
  public.aujourdhui_paris(),
  public.paques(integer),
  public.jours_feries(integer),
  public.est_jour_ouvre(date),
  public.normaliser_nom(text),
  public.bloc_du_perimetre(text),
  public.ca_attribue(date, date, date),
  public.ca_par_ligne(date, date, date),
  public.ca_jour(date, date),
  public.ca_semaine(date, date),
  public.synthese_semaine(date, date),
  public.anomalies_commerciaux(),
  public.reprise_complete_due(text, timestamptz),
  public.filigrane_transactions(),
  public.rapprocher_ids(text, text[]),
  public.etat_collectes(timestamptz)
to service_role;

-- ---------------------------------------------------------------------------
-- Planification : pg_net attend la réponse aussi longtemps que la route peut
-- durer (300 s sur Vercel Hobby, maxDuration de la route) au lieu de 30 s. Le
-- plafond de pg_net (pg_net.max_timeout_ms) vaut 600 000 ms par défaut (README
-- de supabase/pg_net). Seul le délai change ; le reste est repris du lot 1.
-- ---------------------------------------------------------------------------

create or replace function public.declencher_collecte(p_source text) returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if p_source not in ('airtable', 'aircall', 'hubspot') then
    raise exception 'declencher_collecte : source inconnue « % »', p_source;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'collecte_url_base';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'declencher_collecte(%) : secret Vault collecte_url_base ou cron_secret absent', p_source;
  end if;

  return net.http_post(
    url := rtrim(v_url, '/') || '/api/collecte/' || p_source,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 300000
  );
end;
$$;

revoke all on function public.declencher_collecte(text) from public, anon, authenticated, service_role;
