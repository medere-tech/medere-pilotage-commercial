-- Lot 7 bis : fiabilité des déclenchements pg_cron (ADR-003 amendée le 18/12/2026).
--
-- Constat du 18/12/2026 (lecture seule) : du 15/12 0 h au 17/12 23 h, heure de Paris,
-- 37 collectes horaires n'ont laissé aucune ligne dans collect_runs alors que
-- cron.job_run_details les dit « succeeded ». Cause inconnue : net._http_response n'est
-- gardé que 6 h (pg_net.ttl) et les journaux Vercel Hobby 1 h. Cette migration ne
-- corrige pas une cause qu'on ignore : elle garde la trace de chaque déclenchement et
-- de sa réponse, et relance une fois une collecte qui n'a rien laissé.
--
--  1. Journal `declenchements` : une ligne par appel de declencher_collecte et
--     declencher_alertes, écrite dans la MÊME transaction que net.http_post (une
--     requête jamais journalisée est impossible : si l'écriture échoue, la requête
--     sort de la file avec elle). Aucun secret ni adresse : ni URL, ni en-têtes (les
--     en-têtes de net.http_request_queue portent CRON_SECRET).
--  2. Relevé : `relever_declenchements`, toutes les 10 minutes, copie depuis
--     net._http_response la réponse des déclenchements en attente ; sans réponse
--     10 minutes après son délai (300 s), une requête passe « sans_reponse ».
--  3. Rattrapage : `rattraper_collectes`, à la minute 30, relance UNE fois une source
--     qui n'a aucune ligne collect_runs depuis le début de l'heure. Index unique : jamais
--     deux rattrapages d'une source dans la même heure. Pas de rattrapage des alertes :
--     la tâche suivante s'en charge (ADR-003, amendement du lot 5).
--
-- Le mode d'un rattrapage n'est pas transmis : la route Airtable le choisit elle-même
-- par reprise_complete_due (reprise complète si aucune complète réussie depuis 3 h de
-- Paris) ; un rattrapage à 3 h 30 d'une collecte de 3 h manquée est donc complet.
--
-- AUCUN SECRET NI AUCUNE ADRESSE ICI : lus dans Vault à l'exécution, comme avant.
-- Idempotente : « create or replace » pour les fonctions existantes, cron.schedule
-- remplace une tâche de même nom.

-- ---------------------------------------------------------------------------
-- 1. Journal
-- ---------------------------------------------------------------------------

create table public.declenchements (
  id              bigint generated always as identity primary key,
  cible           text not null,
  type            text not null,
  -- Identifiant rendu par net.http_post : c'est l'id de net._http_response.
  requete_id      bigint not null,
  declenche_le    timestamptz not null,
  -- Début de l'heure du déclenchement. Les décalages de Paris sont des heures entières :
  -- le début d'heure UTC est aussi celui de l'heure de Paris, changements d'heure compris.
  heure           timestamptz not null,
  delai_ms        integer not null,
  statut          text not null default 'en_attente',
  code_http       integer,
  delai_depasse   boolean,
  message_erreur  text,
  extrait_reponse text,
  releve_le       timestamptz,
  constraint declenchements_cible_check check (cible in ('airtable', 'aircall', 'flunter', 'alertes')),
  constraint declenchements_type_check check (type in ('horaire', 'rattrapage')),
  constraint declenchements_statut_check check (statut in ('en_attente', 'recu', 'sans_reponse')),
  constraint declenchements_releve_check check ((statut = 'en_attente') = (releve_le is null)),
  constraint declenchements_heure_check check (heure = date_trunc('hour', declenche_le at time zone 'UTC') at time zone 'UTC'),
  constraint declenchements_delai_check check (delai_ms > 0),
  constraint declenchements_extrait_check check (char_length(extrait_reponse) <= 500),
  constraint declenchements_erreur_check check (char_length(message_erreur) <= 500),
  constraint declenchements_rattrapage_alertes_check check (not (type = 'rattrapage' and cible = 'alertes'))
);

comment on table public.declenchements is
  'Lot 7 bis : un déclenchement pg_cron → pg_net par ligne (collecte ou alertes), et la réponse relevée. Aucun secret, aucune adresse. Sans purge (environ 100 lignes par jour).';

create unique index declenchements_requete_unique on public.declenchements (requete_id);
-- Jamais deux rattrapages de la même source dans la même heure.
create unique index declenchements_un_rattrapage_par_heure on public.declenchements (cible, heure) where type = 'rattrapage';
create index declenchements_en_attente_idx on public.declenchements (declenche_le) where statut = 'en_attente';

alter table public.declenchements enable row level security;
-- Aucune politique : seul postgres (tâches pg_cron, éditeur SQL) lit et écrit.
revoke all on public.declenchements from public, anon, authenticated, service_role;
revoke all on sequence public.declenchements_id_seq from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Envoi journalisé (une seule implémentation pour les deux déclencheurs)
-- ---------------------------------------------------------------------------

create function public.envoyer_declenchement(
  p_cible text, p_chemin text, p_type text, p_contexte text, p_maintenant timestamptz
) returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  c_delai_ms constant integer := 300000; -- maxDuration de la route (300 s, Vercel Hobby)
  v_url    text;
  v_secret text;
  v_id     bigint;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'collecte_url_base';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception '% : secret Vault collecte_url_base ou cron_secret absent', p_contexte;
  end if;

  v_id := net.http_post(
    url := rtrim(v_url, '/') || p_chemin,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := c_delai_ms
  );

  insert into public.declenchements (cible, type, requete_id, declenche_le, heure, delai_ms)
  values (p_cible, p_type, v_id, p_maintenant,
          date_trunc('hour', p_maintenant at time zone 'UTC') at time zone 'UTC', c_delai_ms);
  return v_id;
end;
$$;

-- Signature et retour inchangés (identifiant de la requête pg_net) ; seule la trace s'ajoute.
create or replace function public.declencher_collecte(p_source text) returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if p_source not in ('airtable', 'aircall', 'flunter') then
    raise exception 'declencher_collecte : source inconnue « % »', p_source;
  end if;
  return public.envoyer_declenchement(p_source, '/api/collecte/' || p_source, 'horaire',
                                      format('declencher_collecte(%s)', p_source), now());
end;
$$;

create or replace function public.declencher_alertes() returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  return public.envoyer_declenchement('alertes', '/api/alertes', 'horaire', 'declencher_alertes', now());
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Relevé des réponses
-- ---------------------------------------------------------------------------

create function public.relever_declenchements(p_maintenant timestamptz default now()) returns integer
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_recus integer;
  v_perdus integer;
begin
  -- net._http_response n'a pas de clé primaire (relevé du 18/12/2026) : une seule
  -- réponse par requête, la première écrite.
  update public.declenchements d
     set statut = 'recu', releve_le = p_maintenant,
         code_http = r.status_code, delai_depasse = r.timed_out,
         message_erreur = left(r.error_msg, 500), extrait_reponse = left(r.content, 500)
    from (select distinct on (x.id) x.id, x.status_code, x.timed_out, x.error_msg, x.content
            from net._http_response x
           order by x.id, x.created) r
   where r.id = d.requete_id and d.statut = 'en_attente';
  get diagnostics v_recus = row_count;

  -- Sans réponse 10 minutes après son délai : pg_net aurait dû écrire au moins un
  -- « délai dépassé ». 10 minutes pile après le délai : sans réponse.
  update public.declenchements d
     set statut = 'sans_reponse', releve_le = p_maintenant
   where d.statut = 'en_attente'
     and p_maintenant >= d.declenche_le + d.delai_ms * interval '1 millisecond' + interval '10 minutes';
  get diagnostics v_perdus = row_count;

  return v_recus + v_perdus;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Rattrapage à la demi-heure
-- ---------------------------------------------------------------------------

create function public.rattraper_collectes(p_maintenant timestamptz default now()) returns integer
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_heure  timestamptz := date_trunc('hour', p_maintenant at time zone 'UTC') at time zone 'UTC';
  v_source text;
  v_n      integer := 0;
begin
  foreach v_source in array array['airtable', 'aircall', 'flunter'] loop
    -- Toute ligne de l'heure compte (succès, en cours, reportée, échec, non configurée) :
    -- la route a reçu l'appel ; seul le silence complet se rattrape.
    continue when exists (
      select 1 from public.collect_runs r where r.source = v_source and r.started_at >= v_heure);
    continue when exists (
      select 1 from public.declenchements d where d.cible = v_source and d.type = 'rattrapage' and d.heure = v_heure);
    perform public.envoyer_declenchement(v_source, '/api/collecte/' || v_source, 'rattrapage',
                                         format('rattraper_collectes(%s)', v_source), p_maintenant);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Droits : seul postgres (propriétaire, qui exécute les tâches pg_cron)
-- ---------------------------------------------------------------------------

revoke all on function
  public.envoyer_declenchement(text, text, text, text, timestamptz),
  public.declencher_collecte(text),
  public.declencher_alertes(),
  public.relever_declenchements(timestamptz),
  public.rattraper_collectes(timestamptz)
from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Planification
-- ---------------------------------------------------------------------------

select cron.schedule('releve-declenchements', '*/10 * * * *', $$select public.relever_declenchements()$$);
select cron.schedule('rattrapage-collectes', '30 * * * *', $$select public.rattraper_collectes()$$);
