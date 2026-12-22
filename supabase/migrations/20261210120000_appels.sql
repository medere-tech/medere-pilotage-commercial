-- Lot 3 : appels. Flunter lu à sa source (API, ADR-001 amendée le 10/12/2026),
-- Aircall par son API, historique Aircall plus ancien repris de HubSpot (D2).
-- Les indicateurs d'activité sont définis UNE fois ici (CLAUDE.md) ; l'écran
-- ne fait qu'afficher ce que rendent activite_jour et devis_jour.
--
-- Règles appliquées (docs/cadrage.md) :
--   C3  dédoublonnage : même commercial, même numéro haché, même minute ; la
--       minute est celle du DÉBUT de l'appel, tronqué à la minute, heure de Paris.
--       Une paire Aircall + Flunter garde la ligne Aircall (sa durée est le temps
--       de conversation vérifié, docs/donnees.md).
--   C4  décroché : temps de conversation > seuil (réglage seuil_decroche_secondes,
--       30 s au départ), strictement supérieur.
--   C5  heure de Paris ; C6 appels rattachés à leur jour réel (week-end et fériés
--       compris) ; C7 « Équipe - CA seulement » exclu de l'activité ; C8 freelances
--       dans leur bloc ; C10 appels sortants seulement.
-- Toutes les fonctions sont SECURITY INVOKER (droits de l'appelant, RLS en place).

-- ---------------------------------------------------------------------------
-- Journal des collectes : statut « non configurée », source Flunter, verrou
-- ---------------------------------------------------------------------------

-- « non_configuree » : la source n'est pas branchée (clé absente). Ce n'est PAS
-- une collecte réussie : la vue derniere_collecte_reussie ne la voit pas, et
-- l'écran affiche « non configurée » au lieu d'une fausse heure de mise à jour.
-- « hubspot » reste admis : historique du journal et reprise manuelle (D2).
alter table public.collect_runs
  drop constraint collect_runs_source_check,
  add constraint collect_runs_source_check check (source in ('airtable', 'aircall', 'hubspot', 'flunter')),
  drop constraint collect_runs_status_check,
  add constraint collect_runs_status_check check (status in ('en_cours', 'succes', 'echec', 'non_configuree')),
  add constraint collect_runs_non_configuree_check check (status <> 'non_configuree' or error_message is not null);

-- Les lots 1 et 2 ont inscrit « succès, 0 ligne » chaque heure pour Aircall et
-- HubSpot, jamais branchés : c'était trompeur. Ces lignes (sans mode, 0 ligne)
-- sont requalifiées ; les vraies collectes Airtable ne sont pas touchées.
update public.collect_runs
   set status = 'non_configuree', row_count = null,
       error_message = 'requalifiée au lot 3 : collecte vide du socle, source pas encore branchée'
 where source in ('aircall', 'hubspot') and status = 'succes' and row_count = 0 and mode is null;

-- Verrou : une seule exécution « en_cours » par source, garanti par un index
-- unique partiel (deux transactions concurrentes ne peuvent pas passer toutes les
-- deux). Une exécution « en_cours » depuis plus de 15 minutes est une route
-- interrompue (Vercel coupe à 300 s) : elle est close en échec, jamais effacée.
update public.collect_runs
   set status = 'echec', finished_at = greatest(now(), started_at),
       error_message = 'exécution abandonnée : toujours en cours 15 minutes après son début (route interrompue avant sa clôture)'
 where status = 'en_cours' and started_at < now() - interval '15 minutes';

create unique index collect_runs_une_en_cours_par_source on public.collect_runs (source) where status = 'en_cours';

drop function public.ouvrir_collecte(text, text);
drop function public.terminer_collecte(bigint, text, integer, text, text);

-- p_maintenant : l'heure de la base par défaut ; les tests passent une horloge simulée.
create function public.ouvrir_collecte(p_source text, p_mode text default null, p_maintenant timestamptz default now())
returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_id bigint;
  v_en_cours bigint;
begin
  update public.collect_runs
     set status = 'echec', finished_at = p_maintenant,
         error_message = 'exécution abandonnée : toujours en cours 15 minutes après son début (route interrompue avant sa clôture)'
   where source = p_source and status = 'en_cours' and started_at < p_maintenant - interval '15 minutes';
  begin
    insert into public.collect_runs (source, mode, started_at) values (p_source, p_mode, p_maintenant) returning id into v_id;
  exception when unique_violation then
    select r.id into v_en_cours from public.collect_runs r where r.source = p_source and r.status = 'en_cours';
    raise exception 'collecte % déjà en cours (exécution %) : nouvelle exécution refusée', p_source, v_en_cours;
  end;
  return v_id;
end;
$$;

create function public.terminer_collecte(
  p_id bigint, p_statut text, p_lignes integer, p_message text, p_avertissement text default null,
  p_maintenant timestamptz default now()
) returns void
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if p_statut not in ('succes', 'echec', 'non_configuree') then
    raise exception 'collecte % : statut de fin invalide « % »', p_id, p_statut;
  end if;
  update public.collect_runs
     set status = p_statut, finished_at = p_maintenant, row_count = p_lignes, error_message = p_message,
         avertissement = p_avertissement
   where id = p_id and status = 'en_cours';
  if not found then
    raise exception 'collecte % introuvable ou déjà terminée', p_id;
  end if;
end;
$$;

-- Début de la dernière exécution réussie : point de départ de la collecte incrémentale.
create function public.debut_derniere_reussite(p_source text) returns timestamptz
  language sql stable security invoker set search_path = ''
as $$
  select max(r.started_at) from public.collect_runs r where r.source = p_source and r.status = 'succes';
$$;

-- État des sources affichées : dernière réussite, retard (réglage), non configurée
-- (dernière exécution terminée « non_configuree »), avertissement de la dernière réussite.
drop function public.etat_collectes(timestamptz);

create function public.etat_collectes(p_maintenant timestamptz default now())
returns table (source text, derniere_reussite timestamptz, en_retard boolean, non_configuree boolean, avertissement text)
  language sql stable security invoker set search_path = ''
as $$
  with sources (source, ordre) as (
    values ('airtable', 1), ('aircall', 2), ('flunter', 3)
  ),
  seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'retard_collecte_heures') as heures
  ),
  reussites as (
    select distinct on (r.source) r.source, r.finished_at, r.avertissement
      from public.collect_runs r where r.status = 'succes'
     order by r.source, r.finished_at desc, r.id desc
  ),
  dernieres as (
    select distinct on (r.source) r.source, r.status
      from public.collect_runs r where r.status <> 'en_cours'
     order by r.source, r.finished_at desc, r.id desc
  )
  select s.source, re.finished_at,
         re.finished_at is null or seuil.heures is null
           or re.finished_at < p_maintenant - make_interval(secs => (seuil.heures * 3600)::double precision),
         coalesce(de.status = 'non_configuree', false),
         re.avertissement
    from sources s
    cross join seuil
    left join reussites re on re.source = s.source
    left join dernieres de on de.source = s.source
   order by s.ordre;
$$;

-- ---------------------------------------------------------------------------
-- Réglage métier : seuil « décroché » (C4). Modifiable par la directrice commerciale au lot 7 (écran
-- de réglage avec l'accès restreint) ; d'ici là, par migration.
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('seuil_decroche_secondes', 30, 'secondes', 'Temps de conversation au-delà duquel un appel est décroché (règle C4, brief)');

-- ---------------------------------------------------------------------------
-- Tables brutes des appels
-- ---------------------------------------------------------------------------

-- Flunter n'est plus lu par HubSpot : la table du lot 1, jamais remplie, disparaît.
drop table public.hubspot_flunter_calls;

-- Utilisateurs Flunter vus dans les appels (uuid → email de l'utilisateur, un
-- membre de l'équipe Médéré). Rapprochés de l'email de la table Commerciaux à la
-- lecture (appels_sortants) : un rattachement qui change dans Airtable s'applique
-- sans recollecte. Aucun nom.
create table public.flunter_utilisateurs (
  uuid         text primary key,
  email        text,
  collected_at timestamptz not null default now()
);

-- Utilisateurs Aircall vus dans les appels (`user` de l'objet appel : « Full User
-- object who took or made the Call », documentation de l'API Aircall, avec son
-- email). Rattachés exactement comme Flunter (ADR-005 amendée, Q16 close) : email
-- comparé à celui de la table Commerciaux à la lecture. Aucun nom.
create table public.aircall_utilisateurs (
  aircall_user_id text primary key,
  email           text,
  collected_at    timestamptz not null default now()
);

-- Appels Flunter (GET /v1/calls). Champs gardés : ceux des indicateurs, rien de
-- plus (ADR-006). JAMAIS stockés : transcript, transcriptResume, recordingUrl,
-- voiceMailMessageUrl, contact (nom, email), nom de campagne, numéro en clair.
create table public.flunter_calls (
  uuid              text primary key,         -- uuid de l'appel Flunter
  flunter_user_uuid text not null,            -- user.uuid
  numero_hache      text,                     -- HMAC-SHA256 du numéro appelé (« to ») en E.164
  est_entrant       boolean not null,         -- isIncoming
  statut_appel      smallint not null,        -- callStatus (énumération Flunter : 0 Created … 7 Completed, 8 Failed)
  issue_appel       integer,                  -- callOutcome (identifiant d'issue, sans libellé)
  duree_secondes    integer not null,         -- callDuration, telle quelle (Q2 : sonnerie comprise ou non, à confirmer)
  debut             timestamptz not null,     -- createdAt (UTC)
  collected_at      timestamptz not null default now(),
  constraint flunter_calls_duree_check check (duree_secondes >= 0)
);

create index flunter_calls_debut_idx on public.flunter_calls (debut);

-- Aircall : identifiant d'appel de l'API (« sid », égal au call_uuid de la table
-- Airtable « Appels commerciaux », référence de recette) et statut (initial,
-- answered, done : un appel en cours est relu à l'heure suivante).
alter table public.aircall_calls
  add column call_uuid text,
  add column statut text,
  add constraint aircall_calls_direction_check check (direction in ('inbound', 'outbound'));

create index aircall_calls_started_at_idx on public.aircall_calls (started_at);
create index hubspot_aircall_calls_started_at_idx on public.hubspot_aircall_calls (started_at);

alter table public.flunter_calls        enable row level security;
alter table public.flunter_utilisateurs enable row level security;
alter table public.aircall_utilisateurs enable row level security;
revoke all on public.flunter_calls, public.flunter_utilisateurs, public.aircall_utilisateurs from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rapprochement et dédoublonnage (une seule implémentation)
-- ---------------------------------------------------------------------------

-- Email comparé sans tenir compte de la casse ni des espaces autour ; rien d'autre.
create function public.normaliser_email(p_email text) returns text
  language sql immutable security invoker set search_path = ''
as $$
  select nullif(lower(btrim(p_email)), '');
$$;

-- Bloc d'activité d'un périmètre : « Équipe - CA seulement » est exclu (null, C7) ;
-- hors dashboard ou périmètre vide/inconnu : non rattaché (visible, jamais dans l'équipe).
create function public.bloc_activite(p_perimetre text) returns text
  language sql immutable security invoker set search_path = ''
as $$
  select case p_perimetre
           when 'equipe' then 'equipe'
           when 'freelance' then 'freelances'
           when 'equipe_ca_seulement' then null
           else 'non_rattache'
         end;
$$;

-- Bascule de l'historique Aircall : premier appel collecté par l'API Aircall. Avant :
-- historique repris de HubSpot (D2) ; à partir de : API seule. Null tant que l'API
-- n'a rien collecté (la reprise HubSpot refuse alors de tourner). Une seule définition,
-- lue par appels_sortants et par scripts/reprise-hubspot-aircall.ts.
create function public.bascule_aircall() returns timestamptz
  language sql stable security invoker set search_path = ''
as $$
  select min(a.started_at) from public.aircall_calls a;
$$;

-- Tous les appels SORTANTS dont le début est dans [p_debut, p_fin), des trois
-- sources, avec leur commercial et leur statut de doublon (C3).
--   source             : aircall (API), aircall_hubspot (historique D2), flunter ;
--   commercial         : un actif dont la clé est UNIQUE parmi les actifs — email de
--                        l'utilisateur pour Aircall et Flunter, hubspot_id pour
--                        l'historique HubSpot ; sinon null (jamais au hasard) ;
--   cle_rattachement   : identifiant technique de l'utilisateur (jamais l'email) ;
--   duree_conversation : Aircall = ended_at − answered_at (0 sans décroché ou en
--                        cours) ; HubSpot = hs_call_duration ; Flunter = callDuration ;
--   fin                : Aircall = ended_at (début si en cours) ; autres = début + durée ;
--   doublon_de         : null pour la ligne gardée ; sinon la ligne gardée (C3).
-- L'historique HubSpot ne vaut qu'AVANT le premier appel collecté par l'API Aircall :
-- un même appel n'est jamais lu deux fois.
create function public.appels_sortants(p_debut timestamptz, p_fin timestamptz)
returns table (
  source text, id_source text, commercial_record_id text, cle_rattachement text, numero_hache text,
  debut timestamptz, fin timestamptz, duree_conversation numeric(10, 3), doublon_de text, doublon_de_source text
)
  language sql stable security invoker set search_path = ''
as $$
  with actifs as (
    select c.record_id, public.normaliser_email(c.email) as email, nullif(btrim(c.hubspot_id), '') as hubspot_id
      from public.airtable_commerciaux c
     where c.statut = 'actif'
  ),
  par_email as (
    select a.email, min(a.record_id) as record_id from actifs a where a.email is not null group by a.email having count(*) = 1
  ),
  par_hubspot as (
    select a.hubspot_id, min(a.record_id) as record_id from actifs a where a.hubspot_id is not null group by a.hubspot_id having count(*) = 1
  ),
  bascule as (
    select public.bascule_aircall() as instant
  ),
  bruts as (
    select 'aircall'::text as source, a.call_id as id_source, pa.record_id as commercial_record_id,
           a.aircall_user_id as cle_rattachement, a.numero_hache, a.started_at as debut,
           coalesce(a.ended_at, a.started_at) as fin,
           (case when a.answered_at is not null and a.ended_at is not null
                 then greatest(extract(epoch from (a.ended_at - a.answered_at)), 0)
                 else 0 end)::numeric(10, 3) as duree_conversation,
           1 as priorite
      from public.aircall_calls a
      left join public.aircall_utilisateurs ua on ua.aircall_user_id = a.aircall_user_id
      left join par_email pa on pa.email = public.normaliser_email(ua.email)
     where a.direction = 'outbound' and a.started_at >= p_debut and a.started_at < p_fin
    union all
    select 'aircall_hubspot', h.hubspot_call_id, ph.record_id, h.hubspot_owner_id, h.numero_hache, h.started_at,
           h.started_at + make_interval(secs => (coalesce(h.duree_ms, 0) / 1000.0)::double precision),
           (coalesce(h.duree_ms, 0) / 1000.0)::numeric(10, 3),
           1
      from public.hubspot_aircall_calls h
      cross join bascule b
      left join par_hubspot ph on ph.hubspot_id = h.hubspot_owner_id
     where upper(h.direction) = 'OUTBOUND' and h.started_at >= p_debut and h.started_at < p_fin
       and (b.instant is null or h.started_at < b.instant)
    union all
    select 'flunter', f.uuid, pe.record_id, f.flunter_user_uuid, f.numero_hache, f.debut,
           f.debut + make_interval(secs => f.duree_secondes::double precision),
           f.duree_secondes::numeric(10, 3),
           2
      from public.flunter_calls f
      left join public.flunter_utilisateurs u on u.uuid = f.flunter_user_uuid
      left join par_email pe on pe.email = public.normaliser_email(u.email)
     where not f.est_entrant and f.debut >= p_debut and f.debut < p_fin
  ),
  classes as (
    select b.*,
           first_value(b.id_source) over minute as garde_id,
           first_value(b.source) over minute as garde_source
      from bruts b
    window minute as (
      partition by b.commercial_record_id, b.numero_hache, date_trunc('minute', b.debut at time zone 'Europe/Paris')
      order by b.priorite, b.debut, b.id_source
    )
  )
  select c.source, c.id_source, c.commercial_record_id, c.cle_rattachement, c.numero_hache, c.debut, c.fin,
         c.duree_conversation,
         case when c.commercial_record_id is null or c.numero_hache is null
                   or (c.garde_id = c.id_source and c.garde_source = c.source) then null
              else c.garde_id end,
         case when c.commercial_record_id is null or c.numero_hache is null
                   or (c.garde_id = c.id_source and c.garde_source = c.source) then null
              else c.garde_source end
    from classes c;
$$;

-- ---------------------------------------------------------------------------
-- Indicateurs de l'écran quotidien
-- ---------------------------------------------------------------------------

-- Activité téléphonique d'un jour de Paris (aujourd'hui par défaut), sur les appels
-- sortants gardés après dédoublonnage. Une ligne par commercial affiché (même sans
-- appel), puis un total par bloc :
--   equipe       : périmètre « Équipe » (« Équipe - CA seulement » exclu, C7) ;
--   freelances   : périmètre « Freelance » (C8) ;
--   non_rattache : appels sans commercial, hors dashboard ou périmètre vide (total seul).
-- Inclus / exclus, indicateur par indicateur :
--   heure_premier_appel / heure_dernier_appel : DÉBUT du premier / du dernier appel
--       sortant du jour, heure de Paris, tous résultats ;
--   nb_appels : appels sortants, tous résultats et tous statuts (non décrochés,
--       annulés, échoués compris) ; entrants et doublons C3 exclus ;
--   duree_totale_secondes : somme des temps de conversation (Aircall : décroché →
--       fin ; Flunter : callDuration telle quelle, Q2 ouverte), arrondie à la seconde ;
--   nb_decroches : appels dont la conversation dépasse STRICTEMENT le seuil (C4) ;
--   taux_decroche_pct : décrochés / appels × 100, une décimale ; null sans appel ;
--   contacts_uniques : numéros hachés distincts parmi les décrochés (numéro
--       illisible exclu) ; au total d'un bloc, un numéro joint par deux personnes
--       compte une fois ;
--   plus_long_trou_secondes : plus grande plage entre la fin d'un appel (la plus
--       tardive des fins précédentes) et le début du suivant, entre le premier et
--       le dernier appel ; 0 si les appels se chevauchent ; null avec moins de deux
--       appels et sur les lignes de total.
create function public.activite_jour(p_jour date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text,
  heure_premier_appel text, heure_dernier_appel text, nb_appels integer, duree_totale_secondes integer,
  nb_decroches integer, taux_decroche_pct numeric(5, 1), contacts_uniques integer, plus_long_trou_secondes integer,
  seuil_decroche_secondes numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with bornes as (
    select j.jour,
           (j.jour::timestamp at time zone 'Europe/Paris') as debut,
           ((j.jour + 1)::timestamp at time zone 'Europe/Paris') as fin
      from (select coalesce(p_jour, public.aujourdhui_paris()) as jour) j
  ),
  seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_activite(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_activite(c.perimetre) in ('equipe', 'freelances')
  ),
  appels as (
    select a.commercial_record_id, a.numero_hache, a.debut, a.fin, a.duree_conversation,
           coalesce(a.duree_conversation > s.secondes, false) as decroche,
           case when a.commercial_record_id is null then 'non_rattache' else public.bloc_activite(c.perimetre) end as bloc
      from bornes b
      cross join seuil s
      cross join lateral public.appels_sortants(b.debut, b.fin) a
      left join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
     where a.doublon_de is null
  ),
  trous as (
    select x.commercial_record_id, round(max(greatest(extract(epoch from (x.debut - x.fin_precedente)), 0)))::int as trou
      from (
        select a.commercial_record_id, a.debut,
               max(a.fin) over (partition by a.commercial_record_id order by a.debut, a.fin
                                rows between unbounded preceding and 1 preceding) as fin_precedente
          from appels a
         where a.commercial_record_id is not null
      ) x
     where x.fin_precedente is not null
     group by x.commercial_record_id
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_rattache', 30)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id as commercial_record_id, p.hubspot_name as nom,
           min(a.debut) as premier, max(a.debut) as dernier, count(a.debut)::int as nb,
           coalesce(round(sum(a.duree_conversation)), 0)::int as duree,
           count(*) filter (where a.decroche)::int as decroches,
           count(distinct a.numero_hache) filter (where a.decroche)::int as contacts,
           t.trou, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join appels a on a.commercial_record_id = p.record_id
      left join trous t on t.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, t.trou, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           min(a.debut), max(a.debut), count(a.debut)::int,
           coalesce(round(sum(a.duree_conversation)), 0)::int,
           count(*) filter (where a.decroche)::int,
           count(distinct a.numero_hache) filter (where a.decroche)::int,
           null::int, bl.ordre + 5
      from blocs bl
      left join appels a on a.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select b.jour, l.bloc, l.ligne, l.commercial_record_id, l.nom,
         to_char(l.premier at time zone 'Europe/Paris', 'HH24:MI'),
         to_char(l.dernier at time zone 'Europe/Paris', 'HH24:MI'),
         l.nb, l.duree, l.decroches,
         case when l.nb > 0 then round(100.0 * l.decroches / l.nb, 1)::numeric(5, 1) end,
         l.contacts, l.trou, s.secondes::numeric(12, 2), l.ordre
    from lignes l cross join bornes b cross join seuil s
   order by l.ordre, l.nom;
$$;

-- Devis du jour (table Devis d'Airtable, lue par ID), par les blocs du CA :
-- « Équipe - CA seulement » compte dans l'équipe (les devis ne sont pas des
-- données d'appel), freelances à part, devis sans commercial affiché → non attribué.
--   devis_envoyes / montant_envoyes : devis CRÉÉS ce jour-là (heure de Paris,
--       « Created_at », seule date d'envoi disponible), quel que soit leur statut actuel ;
--   devis_signes / montant_signes : devis au statut « Signé » dont la « Date de
--       signature du devis » est ce jour-là.
-- Un devis créé et signé le même jour compte dans les deux colonnes.
create function public.devis_jour(p_jour date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text,
  devis_envoyes integer, montant_envoyes numeric(12, 2), devis_signes integer, montant_signes numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with bornes as (
    select j.jour,
           (j.jour::timestamp at time zone 'Europe/Paris') as debut,
           ((j.jour + 1)::timestamp at time zone 'Europe/Paris') as fin
      from (select coalesce(p_jour, public.aujourdhui_paris()) as jour) j
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null
  ),
  devis as (
    select d.montant_final, p.record_id as commercial_record_id, coalesce(p.bloc, 'non_attribue') as bloc,
           (d.cree_le >= b.debut and d.cree_le < b.fin) as envoye,
           (d.statut = 'signe' and d.date_signature = b.jour) as signe
      from public.airtable_devis d
      cross join bornes b
      left join personnes p on p.record_id = d.commercial_record_id
     where (d.cree_le >= b.debut and d.cree_le < b.fin) or d.date_signature = b.jour
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id as commercial_record_id, p.hubspot_name as nom,
           count(*) filter (where d.envoye)::int as envoyes,
           coalesce(sum(d.montant_final) filter (where d.envoye), 0) as m_envoyes,
           count(*) filter (where d.signe)::int as signes,
           coalesce(sum(d.montant_final) filter (where d.signe), 0) as m_signes,
           bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join devis d on d.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(*) filter (where d.envoye)::int,
           coalesce(sum(d.montant_final) filter (where d.envoye), 0),
           count(*) filter (where d.signe)::int,
           coalesce(sum(d.montant_final) filter (where d.signe), 0),
           bl.ordre + 5
      from blocs bl
      left join devis d on d.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select b.jour, l.bloc, l.ligne, l.commercial_record_id, l.nom, l.envoyes, l.m_envoyes::numeric(12, 2),
         l.signes, l.m_signes::numeric(12, 2), l.ordre
    from lignes l cross join bornes b
   order by l.ordre, l.nom;
$$;

-- Appels sortants sans commercial sur les 30 jours avant p_maintenant, par clé de
-- rattachement (uuid d'utilisateur Flunter, identifiant Aircall, propriétaire
-- HubSpot) : affichés à l'écran et signalés par la collecte, jamais rattachés au hasard.
create function public.anomalies_appels(p_maintenant timestamptz default now())
returns table (source text, cle_rattachement text, nb_appels integer)
  language sql stable security invoker set search_path = ''
as $$
  select a.source, coalesce(a.cle_rattachement, '(vide)'), count(*)::int
    from public.appels_sortants(p_maintenant - interval '30 days', p_maintenant) a
   where a.commercial_record_id is null
   group by a.source, coalesce(a.cle_rattachement, '(vide)')
   order by 1, 2;
$$;

-- Paires fusionnées par C3, par commercial (mesure demandée au rapport du lot 3).
create function public.paires_fusionnees(p_debut timestamptz, p_fin timestamptz)
returns table (commercial_record_id text, nom text, paires_aircall_flunter integer, fusions_meme_source integer)
  language sql stable security invoker set search_path = ''
as $$
  select a.commercial_record_id, c.hubspot_name,
         count(*) filter (where (a.source = 'flunter') <> (a.doublon_de_source = 'flunter'))::int,
         count(*) filter (where (a.source = 'flunter') = (a.doublon_de_source = 'flunter'))::int
    from public.appels_sortants(p_debut, p_fin) a
    left join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
   where a.doublon_de is not null
   group by a.commercial_record_id, c.hubspot_name
   order by a.commercial_record_id;
$$;

-- Contrôle de volume (ADR-001) : appelé AVANT l'enregistrement, il compare le
-- nombre d'appels que la source rend sur une fenêtre au nombre déjà connu sur la
-- même fenêtre. Moins de la moitié (sur au moins 20 connus) : message
-- d'avertissement, inscrit au journal et affiché à l'écran. Rien n'est supprimé.
create function public.controle_volume_appels(p_source text, p_debut timestamptz, p_fin timestamptz, p_rendus integer)
returns text
  language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_connus integer;
begin
  if p_source = 'flunter' then
    select count(*) into v_connus from public.flunter_calls f where f.debut >= p_debut and f.debut < p_fin;
  elsif p_source = 'aircall' then
    select count(*) into v_connus from public.aircall_calls a where a.started_at >= p_debut and a.started_at < p_fin;
  else
    raise exception 'controle_volume_appels : source « % » non prise en charge', p_source;
  end if;
  if v_connus >= 20 and p_rendus < v_connus * 0.5 then
    return format('%s : la source rend %s appels sur la fenêtre relue, la base en connaît déjà %s (baisse brutale de volume)',
                  p_source, p_rendus, v_connus);
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on all functions in schema public from public, anon, authenticated;

grant select, insert, update on public.flunter_calls, public.flunter_utilisateurs, public.aircall_utilisateurs to service_role;
grant select, insert, update on public.aircall_calls, public.hubspot_aircall_calls to service_role;
grant execute on function
  public.ouvrir_collecte(text, text, timestamptz),
  public.terminer_collecte(bigint, text, integer, text, text, timestamptz),
  public.debut_derniere_reussite(text),
  public.etat_collectes(timestamptz),
  public.normaliser_email(text),
  public.bascule_aircall(),
  public.bloc_activite(text),
  public.appels_sortants(timestamptz, timestamptz),
  public.activite_jour(date),
  public.devis_jour(date),
  public.anomalies_appels(timestamptz),
  public.paires_fusionnees(timestamptz, timestamptz),
  public.controle_volume_appels(text, timestamptz, timestamptz, integer)
to service_role;
