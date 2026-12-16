-- Correctif 6 bis (16/12/2026).
--
-- 1. C25 (décision de Déthié, ADR-006 au titre de la minimisation) : les appels d'un
--    utilisateur Aircall ou Flunter qui ne correspond à aucun commercial actif de la table
--    Commerciaux, et les appels sans utilisateur, sont ignorés partout : pas stockés à la
--    collecte (la collecte ne garde que les utilisateurs rendus par utilisateurs_rattachables),
--    absents de appels_sortants donc de tous les indicateurs (C23 compris), plus de bloc
--    « non rattaché » ni d'avertissement pour les appels. Les appels déjà en base de ces
--    utilisateurs, et ces utilisateurs eux-mêmes (leur email), sont supprimés ci-dessous.
--    Même règle pour l'historique Aircall repris de HubSpot, par hubspot_id (ADR-005).
--    Une personne ajoutée plus tard à la table Commerciaux : ses appels arrivent à la
--    collecte suivante, son historique par la reprise manuelle (docs/mise-en-service.md).
--
-- 2. Verrou des collectes : la reprise manuelle Aircall du 16/12 (exécution 469) a été
--    close en échec par la collecte horaire 15 minutes après son DÉBUT, alors qu'elle
--    travaillait. Désormais une exécution déclare son type (horaire ou reprise), une
--    reprise prolonge son verrou par un battement de cœur, et seule une exécution sans
--    signe de vie (début ou dernier battement) depuis plus de 15 minutes est bloquée.
--    Pendant une reprise vivante, la collecte horaire de la même source est « reportée »
--    (ligne au journal avec son motif) : elle n'entre pas en conflit et ne la clôt pas.

-- ---------------------------------------------------------------------------
-- 1. Rattachement des appels (une seule implémentation)
-- ---------------------------------------------------------------------------

-- Commerciaux actifs par email normalisé, l'email étant UNIQUE parmi les actifs (ADR-005).
create function public.commerciaux_par_email()
returns table (email text, record_id text)
  language sql stable security invoker set search_path = ''
as $$
  select e.email, min(e.record_id)
    from (select public.normaliser_email(c.email) as email, c.record_id
            from public.airtable_commerciaux c where c.statut = 'actif') e
   where e.email is not null
   group by e.email
  having count(*) = 1;
$$;

-- Commerciaux actifs par hubspot_id, unique parmi les actifs (historique HubSpot, D2).
create function public.commerciaux_par_hubspot()
returns table (hubspot_id text, record_id text)
  language sql stable security invoker set search_path = ''
as $$
  select h.hubspot_id, min(h.record_id)
    from (select nullif(btrim(c.hubspot_id), '') as hubspot_id, c.record_id
            from public.airtable_commerciaux c where c.statut = 'actif') h
   where h.hubspot_id is not null
   group by h.hubspot_id
  having count(*) = 1;
$$;

-- Tri des utilisateurs Aircall ou Flunter lus par la collecte : rend la clé des seuls
-- utilisateurs rattachés à un commercial actif. p_utilisateurs : [{"cle": …, "email": …}].
create function public.utilisateurs_rattachables(p_utilisateurs jsonb)
returns table (cle text)
  language sql stable security invoker set search_path = ''
as $$
  select distinct u.cle
    from jsonb_to_recordset(coalesce(p_utilisateurs, '[]'::jsonb)) as u(cle text, email text)
    join public.commerciaux_par_email() ce on ce.email = public.normaliser_email(u.email)
   where u.cle is not null;
$$;

-- Même tri pour les propriétaires HubSpot de l'historique Aircall (reprise D2).
create function public.proprietaires_rattachables(p_proprietaires text[])
returns setof text
  language sql stable security invoker set search_path = ''
as $$
  select distinct p
    from unnest(coalesce(p_proprietaires, '{}'::text[])) p
    join public.commerciaux_par_hubspot() ch on ch.hubspot_id = nullif(btrim(p), '');
$$;

-- appels_sortants : signature et colonnes inchangées ; seuls les appels rattachés à un
-- commercial actif sortent (jointures internes). commercial_record_id n'est jamais null.
create or replace function public.appels_sortants(p_debut timestamptz, p_fin timestamptz)
returns table (
  source text, id_source text, commercial_record_id text, cle_rattachement text, numero_hache text,
  debut timestamptz, fin timestamptz, duree_conversation numeric(10, 3), doublon_de text, doublon_de_source text
)
  language sql stable security invoker set search_path = ''
as $$
  with bascule as (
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
      join public.aircall_utilisateurs ua on ua.aircall_user_id = a.aircall_user_id
      join public.commerciaux_par_email() pa on pa.email = public.normaliser_email(ua.email)
     where a.direction = 'outbound' and a.started_at >= p_debut and a.started_at < p_fin
    union all
    select 'aircall_hubspot', h.hubspot_call_id, ph.record_id, h.hubspot_owner_id, h.numero_hache, h.started_at,
           h.started_at + make_interval(secs => (coalesce(h.duree_ms, 0) / 1000.0)::double precision),
           (coalesce(h.duree_ms, 0) / 1000.0)::numeric(10, 3),
           1
      from public.hubspot_aircall_calls h
      cross join bascule b
      join public.commerciaux_par_hubspot() ph on ph.hubspot_id = nullif(btrim(h.hubspot_owner_id), '')
     where upper(h.direction) = 'OUTBOUND' and h.started_at >= p_debut and h.started_at < p_fin
       and (b.instant is null or h.started_at < b.instant)
    union all
    select 'flunter', f.uuid, pe.record_id, f.flunter_user_uuid, f.numero_hache, f.debut,
           f.debut + make_interval(secs => f.duree_secondes::double precision),
           f.duree_secondes::numeric(10, 3),
           2
      from public.flunter_calls f
      join public.flunter_utilisateurs u on u.uuid = f.flunter_user_uuid
      join public.commerciaux_par_email() pe on pe.email = public.normaliser_email(u.email)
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
         case when c.numero_hache is null or (c.garde_id = c.id_source and c.garde_source = c.source) then null
              else c.garde_id end,
         case when c.numero_hache is null or (c.garde_id = c.id_source and c.garde_source = c.source) then null
              else c.garde_source end
    from classes c;
$$;

-- Plus aucun signalement d'appels sans commercial : ils ne sont plus stockés.
drop function public.anomalies_appels(timestamptz);

-- activite_jour : signature inchangée ; plus de bloc « non rattaché ». Un commercial actif
-- « Hors dashboard » (ou au périmètre vide) garde ses appels en base mais n'est affiché nulle part.
create or replace function public.activite_jour(p_jour date default null)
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
           public.bloc_activite(c.perimetre) as bloc
      from bornes b
      cross join seuil s
      cross join lateral public.appels_sortants(b.debut, b.fin) a
      join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
     where a.doublon_de is null
  ),
  trous as (
    select x.commercial_record_id, round(max(greatest(extract(epoch from (x.debut - x.fin_precedente)), 0)))::int as trou
      from (
        select a.commercial_record_id, a.debut,
               max(a.fin) over (partition by a.commercial_record_id order by a.debut, a.fin
                                rows between unbounded preceding and 1 preceding) as fin_precedente
          from appels a
      ) x
     where x.fin_precedente is not null
     group by x.commercial_record_id
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20)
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

-- Suppression des appels déjà en base sans commercial actif (C25). Garde-fou : si la
-- table Commerciaux n'a aucun actif (jamais collectée), rien n'est supprimé. Les comptes
-- supprimés par table sont écrits dans le journal de la migration (raise notice).
do $$
declare
  v_n integer;
begin
  if not exists (select 1 from public.airtable_commerciaux where statut = 'actif') then
    raise notice 'C25 : aucun commercial actif en base, aucune suppression';
    return;
  end if;

  delete from public.aircall_calls a
   where a.aircall_user_id is null
      or not exists (
        select 1 from public.aircall_utilisateurs u
          join public.commerciaux_par_email() ce on ce.email = public.normaliser_email(u.email)
         where u.aircall_user_id = a.aircall_user_id);
  get diagnostics v_n = row_count;
  raise notice 'C25 : % appels Aircall supprimés', v_n;

  delete from public.aircall_utilisateurs u
   where not exists (select 1 from public.commerciaux_par_email() ce where ce.email = public.normaliser_email(u.email));
  get diagnostics v_n = row_count;
  raise notice 'C25 : % utilisateurs Aircall supprimés', v_n;

  delete from public.flunter_calls f
   where not exists (
        select 1 from public.flunter_utilisateurs u
          join public.commerciaux_par_email() ce on ce.email = public.normaliser_email(u.email)
         where u.uuid = f.flunter_user_uuid);
  get diagnostics v_n = row_count;
  raise notice 'C25 : % appels Flunter supprimés', v_n;

  delete from public.flunter_utilisateurs u
   where not exists (select 1 from public.commerciaux_par_email() ce where ce.email = public.normaliser_email(u.email));
  get diagnostics v_n = row_count;
  raise notice 'C25 : % utilisateurs Flunter supprimés', v_n;

  delete from public.hubspot_aircall_calls h
   where not exists (select 1 from public.commerciaux_par_hubspot() ch where ch.hubspot_id = nullif(btrim(h.hubspot_owner_id), ''));
  get diagnostics v_n = row_count;
  raise notice 'C25 : % appels de l''historique HubSpot supprimés', v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Verrou : type d'exécution, battement de cœur, collecte reportée
-- ---------------------------------------------------------------------------

alter table public.collect_runs
  add column type_execution text not null default 'horaire',
  add column dernier_battement timestamptz,
  add constraint collect_runs_type_execution_check check (type_execution in ('horaire', 'reprise')),
  drop constraint collect_runs_status_check,
  add constraint collect_runs_status_check check (status in ('en_cours', 'succes', 'echec', 'non_configuree', 'reportee')),
  add constraint collect_runs_reportee_check check (status <> 'reportee' or error_message is not null);

comment on column public.collect_runs.type_execution is
  'horaire : route de collecte (Vercel coupe à 300 s) ; reprise : script manuel, long, qui bat.';
comment on column public.collect_runs.dernier_battement is
  'Dernier signe de vie d''une exécution en cours (null : son début). Sans signe de vie depuis plus de 15 minutes, elle est bloquée.';

-- Close en échec les exécutions de la source sans signe de vie depuis plus de 15 minutes.
create function public.liberer_collectes_bloquees(p_source text, p_maintenant timestamptz)
returns void
  language sql security invoker set search_path = ''
as $$
  update public.collect_runs
     set status = 'echec', finished_at = greatest(p_maintenant, started_at),
         error_message = 'exécution abandonnée : aucun signe de vie (début ou battement) depuis plus de 15 minutes, interrompue avant sa clôture'
   where source = p_source and status = 'en_cours'
     and coalesce(dernier_battement, started_at) < p_maintenant - interval '15 minutes';
$$;

-- Ouverture d'une exécution, ou report d'une collecte horaire pendant une reprise vivante.
create function public.ouvrir_ou_reporter_collecte(
  p_source text, p_mode text default null, p_type text default 'horaire', p_maintenant timestamptz default now()
) returns table (execution_id bigint, reportee boolean, motif text)
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_id bigint;
  v_reprise bigint;
  v_vie timestamptz;
  v_motif text;
  v_en_cours bigint;
begin
  if p_type is null or p_type not in ('horaire', 'reprise') then
    raise exception 'collecte % : type d’exécution invalide « % »', p_source, p_type;
  end if;
  perform public.liberer_collectes_bloquees(p_source, p_maintenant);

  if p_type = 'horaire' then
    select r.id, coalesce(r.dernier_battement, r.started_at) into v_reprise, v_vie
      from public.collect_runs r
     where r.source = p_source and r.status = 'en_cours' and r.type_execution = 'reprise';
    if v_reprise is not null then
      v_motif := format('collecte horaire reportée : reprise manuelle en cours (exécution %s, dernier signe de vie à %s, heure de Paris)',
                        v_reprise, to_char(v_vie at time zone 'Europe/Paris', 'HH24:MI'));
      insert into public.collect_runs (source, mode, type_execution, status, started_at, finished_at, error_message)
      values (p_source, p_mode, 'horaire', 'reportee', p_maintenant, p_maintenant, v_motif)
      returning id into v_id;
      return query select v_id, true, v_motif;
      return;
    end if;
  end if;

  begin
    insert into public.collect_runs (source, mode, type_execution, started_at)
    values (p_source, p_mode, p_type, p_maintenant)
    returning id into v_id;
  exception when unique_violation then
    select r.id into v_en_cours from public.collect_runs r where r.source = p_source and r.status = 'en_cours';
    raise exception 'collecte % déjà en cours (exécution %) : nouvelle exécution refusée', p_source, v_en_cours;
  end;
  return query select v_id, false, null::text;
end;
$$;

-- ouvrir_collecte (route Airtable, reprise HubSpot) : même logique, type « horaire » ;
-- pendant une reprise vivante elle refuse (exception) au lieu d'écrire une ligne reportée
-- qu'un appelant sans gestion du report prendrait pour une exécution ouverte.
create or replace function public.ouvrir_collecte(p_source text, p_mode text default null, p_maintenant timestamptz default now())
returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v record;
begin
  select o.execution_id, o.reportee, o.motif into v
    from public.ouvrir_ou_reporter_collecte(p_source, p_mode, 'horaire', p_maintenant) o;
  if v.reportee then
    raise exception '%', v.motif;
  end if;
  return v.execution_id;
end;
$$;

-- Battement de cœur : prolonge le verrou d'une exécution en cours ; refusé si elle est
-- terminée (close entre-temps) : l'appelant s'arrête au lieu de travailler à vide.
create function public.battre_collecte(p_id bigint, p_maintenant timestamptz default now())
returns void
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  update public.collect_runs set dernier_battement = p_maintenant where id = p_id and status = 'en_cours';
  if not found then
    raise exception 'collecte % introuvable ou déjà terminée : battement refusé', p_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on function
  public.commerciaux_par_email(),
  public.commerciaux_par_hubspot(),
  public.utilisateurs_rattachables(jsonb),
  public.proprietaires_rattachables(text[]),
  public.liberer_collectes_bloquees(text, timestamptz),
  public.ouvrir_ou_reporter_collecte(text, text, text, timestamptz),
  public.battre_collecte(bigint, timestamptz)
from public, anon, authenticated;

grant execute on function
  public.commerciaux_par_email(),
  public.commerciaux_par_hubspot(),
  public.utilisateurs_rattachables(jsonb),
  public.proprietaires_rattachables(text[]),
  public.liberer_collectes_bloquees(text, timestamptz),
  public.ouvrir_ou_reporter_collecte(text, text, text, timestamptz),
  public.battre_collecte(bigint, timestamptz)
to service_role;
