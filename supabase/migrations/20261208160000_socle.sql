-- Lot 1 — Socle : journal des collectes et tables brutes par source.
--
-- Règles (ADR-002, ADR-006) :
--   * RLS activée sur chaque table, AUCUNE politique : seul le serveur, avec la
--     clé secrète (rôle service_role, qui contourne la RLS), lit et écrit.
--   * Les rôles de l'API publique (anon, authenticated) perdent en plus tout
--     privilège : sur Supabase, les objets créés dans public leur sont ouverts
--     par défaut. Défense en profondeur : sans privilège, pas même un accès vide.
--   * Tables brutes : uniquement les champs nécessaires aux indicateurs. Clé
--     primaire = identifiant de la source (upsert idempotent). Aucun nom, email,
--     titre, résumé ni enregistrement d'appel de PS ; numéros stockés hachés
--     (HMAC-SHA256 du numéro E.164, secret PHONE_HASH_SECRET).
--   * Heures en timestamptz (UTC) ; l'affichage passe à l'heure de Paris.
-- Les lots 2 et 3 compléteront ces tables par de nouvelles migrations.

-- ---------------------------------------------------------------------------
-- Journal des collectes
-- ---------------------------------------------------------------------------

create table public.collect_runs (
  id            bigint generated always as identity primary key,
  source        text        not null,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text        not null default 'en_cours',
  row_count     integer,
  error_message text,
  constraint collect_runs_source_check check (source in ('airtable', 'aircall', 'hubspot')),
  constraint collect_runs_status_check check (status in ('en_cours', 'succes', 'echec')),
  constraint collect_runs_fin_check check ((status = 'en_cours') = (finished_at is null)),
  constraint collect_runs_ordre_check check (finished_at is null or finished_at >= started_at),
  constraint collect_runs_succes_check check (status <> 'succes' or (row_count is not null and row_count >= 0)),
  constraint collect_runs_echec_check check (status <> 'echec' or error_message is not null)
);

comment on table public.collect_runs is
  'Une ligne par exécution de collecte (ADR-003) : source, début, fin, statut, lignes collectées, erreur.';

create index collect_runs_source_fin_idx on public.collect_runs (source, finished_at desc) where status = 'succes';

-- Heure de la dernière collecte réussie, par source. security_invoker : la vue
-- applique les droits et la RLS de celui qui la lit, pas de son propriétaire.
create view public.derniere_collecte_reussie with (security_invoker = true) as
  select distinct on (source) source, finished_at, row_count
  from public.collect_runs
  where status = 'succes'
  order by source, finished_at desc;

-- Ouvre une exécution « en_cours » ; l'heure de début est celle de la base.
create function public.ouvrir_collecte(p_source text) returns bigint
  language sql
  security invoker
  set search_path = ''
as $$
  insert into public.collect_runs (source) values (p_source) returning id;
$$;

-- Termine une exécution « en_cours » ; l'heure de fin est celle de la base.
create function public.terminer_collecte(p_id bigint, p_statut text, p_lignes integer, p_message text) returns void
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if p_statut not in ('succes', 'echec') then
    raise exception 'collecte % : statut de fin invalide « % »', p_id, p_statut;
  end if;
  update public.collect_runs
     set status = p_statut, finished_at = now(), row_count = p_lignes, error_message = p_message
   where id = p_id and status = 'en_cours';
  if not found then
    raise exception 'collecte % introuvable ou déjà terminée', p_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Airtable (base « Médéré ») — clé : identifiant d'enregistrement Airtable
-- ---------------------------------------------------------------------------

create table public.airtable_commerciaux (
  record_id     text primary key,
  hubspot_id    text,
  email         text,
  hubspot_name  text,
  slack_user_id text,
  statut        text,
  collected_at  timestamptz not null default now()
);

create table public.airtable_transactions (
  record_id     text primary key,
  date_ca       date,           -- « Date de comptabilisation CA » (règle C1)
  montant_final numeric(12, 2), -- négatif pour une désinscription
  type          text,           -- Inscription / Désinscription / Devis
  deal_closer   text,           -- nom du commercial (règle C2, ADR-005)
  format        text,
  specialite    text,
  cree_le       timestamptz,
  modifie_le    timestamptz,    -- « Dernière modification », pour la collecte incrémentale
  collected_at  timestamptz not null default now()
);

create table public.airtable_inscriptions (
  record_id        text primary key,
  date_email       date,
  frais            numeric(12, 2),
  deal_closer      text,
  source           text,
  hubspot_owner_id text,
  collected_at     timestamptz not null default now()
);

create table public.airtable_desinscriptions (
  record_id            text primary key,
  date_email           date,
  frais                numeric(12, 2),
  deal_closer          text,
  deal_closer_retraite text,
  collected_at         timestamptz not null default now()
);

create table public.airtable_devis (
  record_id            text primary key,
  statut               text,
  cree_le              timestamptz,
  date_signature       date,
  montant_final        numeric(12, 2),
  commercial_record_id text,
  collected_at         timestamptz not null default now()
);

-- Aucun nom, email ni RPPS du PS : l'identifiant d'enregistrement suffit.
create table public.airtable_clients (
  record_id                   text primary key,
  telephone_hache             text,
  type_client_2026            text,
  total_inscriptions_2025     numeric(12, 2),
  proprietaire_contact        text,
  dernier_appel_aircall       timestamptz,
  collected_at                timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Aircall (API publique) — clé : identifiant d'appel Aircall
-- ---------------------------------------------------------------------------

create table public.aircall_calls (
  call_id         text primary key,
  aircall_user_id text,
  direction       text,
  started_at      timestamptz,
  answered_at     timestamptz,
  ended_at        timestamptz,
  numero_hache    text,
  collected_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- HubSpot (objet CALL) — clé : identifiant d'appel HubSpot
-- ---------------------------------------------------------------------------

-- Appels Flunter : filtre hs_object_source_detail_1 = 'Flunter' (ADR-001).
create table public.hubspot_flunter_calls (
  hubspot_call_id  text primary key,
  hubspot_owner_id text,
  direction        text,
  started_at       timestamptz,
  duree_ms         bigint,
  numero_hache     text,
  collected_at     timestamptz not null default now()
);

-- Reprise unique de l'historique Aircall depuis HubSpot (cadrage D2).
create table public.hubspot_aircall_calls (
  hubspot_call_id  text primary key,
  hubspot_owner_id text,
  source_detail    text, -- un des trois libellés de source Aircall
  direction        text,
  started_at       timestamptz,
  duree_ms         bigint,
  numero_hache     text,
  collected_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Sécurité : RLS sans politique, aucun privilège pour l'API publique
-- ---------------------------------------------------------------------------

alter table public.collect_runs             enable row level security;
alter table public.airtable_commerciaux     enable row level security;
alter table public.airtable_transactions    enable row level security;
alter table public.airtable_inscriptions    enable row level security;
alter table public.airtable_desinscriptions enable row level security;
alter table public.airtable_devis           enable row level security;
alter table public.airtable_clients         enable row level security;
alter table public.aircall_calls            enable row level security;
alter table public.hubspot_flunter_calls    enable row level security;
alter table public.hubspot_aircall_calls    enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- Les objets créés par les migrations suivantes naissent fermés eux aussi.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
-- Postgres accorde EXECUTE à PUBLIC sur toute nouvelle fonction par un privilège
-- par défaut GLOBAL, que la ligne précédente (limitée au schéma) ne retire pas
-- (documentation Postgres, ALTER DEFAULT PRIVILEGES). On le retire globalement
-- pour les objets créés par le rôle qui applique les migrations.
alter default privileges revoke execute on functions from public;

grant select on public.derniere_collecte_reussie to service_role;
grant execute on function public.ouvrir_collecte(text) to service_role;
grant execute on function public.terminer_collecte(bigint, text, integer, text) to service_role;
