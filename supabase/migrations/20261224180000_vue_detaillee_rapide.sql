-- Lot 9.3.2a : la Vue détaillée plus rapide. Mêmes règles, mêmes résultats, sans répétition.
--
-- Mesuré en production le 24/12/2026 sur 90 jours (base au repos) : « Où ça décroche » 2,7 s,
-- constat 2,9 s ; le double quand plusieurs lectures tournent ensemble. Trois causes :
--   1. conversion_appels relisait toute la liste des ventes pour chaque contact (4 784 fois), et le
--      calendrier jour par jour, deux fois ;
--   2. les clients non appelés et la page de clients triaient tous les appels connus (72 647), dont
--      moins de 10 % vont à ces clients ;
--   3. le bloc d'une personne était recalculé pour chaque appel.
-- ou_ca_decroche et constat_vue_detaillee ne changent pas : ce qu'elles appellent va plus vite.
--
-- appels_sortants est lue aussi par le brief du matin (alertes_activite) et l'écran du jour
-- (activite_jour) : mêmes lignes, gardé par tests/base/vue-detaillee-rapide.test.ts. Aucun délai ni
-- paramètre de la base ne change.

-- ---------------------------------------------------------------------------
-- Appels
-- ---------------------------------------------------------------------------

-- appels_sortants : même corps (C3, C25 ; lot 6 bis). Nouveau, facultatif : p_numeros, pour ne lire que les
-- appels de certains numéros hachés. Un doublon a toujours le même numéro que l'appel gardé : filtrer
-- avant de dédoublonner ne change aucune ligne. null : tous les appels ; liste vide : aucun.
drop function public.appels_sortants(timestamptz, timestamptz);

create function public.appels_sortants(p_debut timestamptz, p_fin timestamptz, p_numeros text[] default null)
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
       and (p_numeros is null or a.numero_hache in (select n from unnest(p_numeros) n))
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
       and (p_numeros is null or h.numero_hache in (select n from unnest(p_numeros) n))
    union all
    select 'flunter', f.uuid, pe.record_id, f.flunter_user_uuid, f.numero_hache, f.debut,
           f.debut + make_interval(secs => f.duree_secondes::double precision),
           f.duree_secondes::numeric(10, 3),
           2
      from public.flunter_calls f
      join public.flunter_utilisateurs u on u.uuid = f.flunter_user_uuid
      join public.commerciaux_par_email() pe on pe.email = public.normaliser_email(u.email)
     where not f.est_entrant and f.debut >= p_debut and f.debut < p_fin
       and (p_numeros is null or f.numero_hache in (select n from unnest(p_numeros) n))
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

-- derniers_appels : dernier appel sortant dédoublonné de chaque numéro haché, avant p_maintenant.
-- p_numeros : comme appels_sortants. Le premier appel de chaque outil a sa propre fonction, ci-dessous.
drop function public.derniers_appels(timestamptz);

create function public.derniers_appels(p_maintenant timestamptz default now(), p_numeros text[] default null)
returns table (numero_hache text, dernier timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select a.numero_hache, max(a.debut)
    from public.appels_sortants('-infinity'::timestamptz, p_maintenant, p_numeros) a
   where a.doublon_de is null
   group by a.numero_hache;
$$;

-- Premier appel sortant dédoublonné de chaque outil (couverture de C23) : on lit le jour du premier
-- appel brut, puis le jour brut suivant tant qu'aucun appel de ce jour ne compte (doublons,
-- utilisateur sans commercial). Les doublons sont dans la même minute, donc dans le même jour.
create function public.premiers_appels(p_maintenant timestamptz default now())
returns table (aircall timestamptz, flunter timestamptz)
  language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_outil text;
  v_depuis timestamptz;
  v_brut timestamptz;
  v_jour date;
  v_premier timestamptz;
begin
  foreach v_outil in array array['aircall', 'flunter'] loop
    v_depuis := '-infinity';
    loop
      v_premier := null;
      if v_outil = 'aircall' then
        v_brut := least((select min(a.started_at) from public.aircall_calls a where a.direction = 'outbound' and a.started_at >= v_depuis and a.started_at < p_maintenant),
                        (select min(h.started_at) from public.hubspot_aircall_calls h where upper(h.direction) = 'OUTBOUND' and h.started_at >= v_depuis and h.started_at < p_maintenant));
      else
        v_brut := (select min(f.debut) from public.flunter_calls f where not f.est_entrant and f.debut >= v_depuis and f.debut < p_maintenant);
      end if;
      exit when v_brut is null;
      v_jour := public.jour_paris(v_brut);
      v_depuis := (v_jour + 1)::timestamp at time zone 'Europe/Paris';
      select min(s.debut) into v_premier
        from public.appels_sortants(v_jour::timestamp at time zone 'Europe/Paris', least(v_depuis, p_maintenant)) s
       where s.doublon_de is null and (s.source = 'flunter') = (v_outil = 'flunter');
      exit when v_premier is not null;
    end loop;
    if v_outil = 'aircall' then aircall := v_premier; else flunter := v_premier; end if;
  end loop;
  return next;
end;
$$;

-- contacts_joints et appels_periode : mêmes définitions (C26, C49) ; le bloc est lu une fois par
-- personne, pas une fois par appel.
create or replace function public.contacts_joints(p_debut date, p_fin date)
returns table (jour date, commercial_record_id text, bloc text, numero_hache text)
  language sql stable security invoker set search_path = ''
as $$
  with seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  ),
  personnes as materialized (
    select c.record_id, public.bloc_activite(c.perimetre) as bloc from public.airtable_commerciaux c where c.statut = 'actif'
  )
  select distinct public.jour_paris(a.debut), a.commercial_record_id, p.bloc, a.numero_hache
    from seuil s
    cross join lateral public.appels_sortants(p_debut::timestamp at time zone 'Europe/Paris',
                                              (p_fin + 1)::timestamp at time zone 'Europe/Paris') a
    join personnes p on p.record_id = a.commercial_record_id
   where a.doublon_de is null
     and a.numero_hache is not null
     and coalesce(a.duree_conversation > s.secondes, false)
     and p.bloc in ('equipe', 'freelances');
$$;

create or replace function public.appels_periode(p_debut date, p_fin date)
returns table (bloc text, nb_appels integer, nb_decroches integer)
  language sql stable security invoker set search_path = ''
as $$
  with seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  ),
  personnes as materialized (
    select c.record_id, public.bloc_activite(c.perimetre) as bloc from public.airtable_commerciaux c where c.statut = 'actif'
  ),
  a as materialized (
    select p.bloc, coalesce(x.duree_conversation > s.secondes, false) as decroche
      from seuil s
      cross join lateral public.appels_sortants(p_debut::timestamp at time zone 'Europe/Paris', (p_fin + 1)::timestamp at time zone 'Europe/Paris') x
      join personnes p on p.record_id = x.commercial_record_id
     where x.doublon_de is null
  )
  select b.bloc, count(a.bloc)::int, (count(*) filter (where a.decroche))::int
    from (values ('equipe'), ('freelances')) b (bloc)
    left join a on a.bloc = b.bloc
   group by b.bloc;
$$;

-- ---------------------------------------------------------------------------
-- Conversion (C26)
-- ---------------------------------------------------------------------------

-- Chaque jour de [p_debut, p_fin] avec son jour ouvré suivant : la règle de jour_ouvre_suivant, le
-- calendrier étant lu une seule fois. Sans jour ouvré dans les 15 jours : la même erreur visible.
create function public.jours_ouvres_suivants(p_debut date, p_fin date)
returns table (jour date, suivant date)
  language sql stable security invoker set search_path = ''
as $$
  with ouvres as materialized (
    select o.jour from public.jours_ouvres(p_debut + 1, p_fin + 15) o
  )
  select d::date, coalesce((select min(o.jour) from ouvres o where o.jour > d::date and o.jour <= d::date + 15), public.jour_ouvre_suivant(d::date))
    from generate_series(p_debut::timestamp, p_fin::timestamp, interval '1 day') d;
$$;

-- conversion_appels : même définition (C26, lots 8 et 8 ter).
create or replace function public.conversion_appels(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (
  periode text, debut date, fin date, jours_murs integer, dernier_jour_mur date, disponible boolean, motif text,
  bloc text, ligne text, commercial_record_id text, nom text,
  nb_contacts integer, nb_convertis integer, nb_sans_client integer, nb_numero_partage integer,
  taux_pct numeric(12, 1), part_sans_client_pct numeric(12, 1), ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_aujourdhui date := public.jour_paris(p_maintenant);
  v_debut date;
  v_fin date;
  v_motif text;
  v_dernier date;
  v_murs integer;
  v_jours date[];
  v_suivants date[];
  v_dernieres_ventes date;
  v_appels date := public.debut_appels_complets();
begin
  select b.debut, b.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui), p_du) b;

  select case when r.etat is distinct from 'ok' then 'la liste des clients et de leurs inscriptions n''a pas pu être vérifiée dans Airtable' end
    into v_motif
    from (select 1) x left join public.regle_reinscription r on true;
  if v_motif is null then
    select case when l.etat is distinct from 'ok' then 'le lien entre les ventes et les clients n''a pas pu être vérifié dans Airtable' end
      into v_motif
      from (select 1) x left join public.regle_liens_clients l on true;
  end if;
  if v_motif is null and not exists (select 1 from public.airtable_clients cl where cl.telephone_hache is not null) then
    v_motif := 'aucun numéro de client utilisable n''a encore été collecté';
  end if;
  -- Lot 8 ter : jamais de taux sur une période dont une partie des appels manque, ni au jour (C26).
  if v_motif is null and v_appels is null then
    v_motif := 'aucun appel Aircall ou aucun appel Flunter n''a encore été collecté';
  elsif v_motif is null and v_debut < v_appels then
    v_motif := format('les appels des deux outils (Aircall et Flunter) ne sont complets que depuis le %s, et la période commence avant',
                      to_char(v_appels, 'DD/MM/YYYY'));
  elsif v_motif is null and v_debut = v_fin then
    v_motif := 'la conversion ne se lit pas sur un seul jour : choisir au moins deux jours';
  end if;
  if v_motif is not null then
    return query select p_periode, v_debut, v_fin, 0, null::date, false, v_motif,
                        null::text, null::text, null::text, null::text, 0, 0, 0, 0, null::numeric(12, 1), null::numeric(12, 1), 0;
    return;
  end if;

  -- Jours mûrs : un préfixe de la période (le jour ouvré suivant est croissant). Le calendrier est
  -- lu une seule fois pour toute la période.
  select max(s.jour), count(*)::int, array_agg(s.jour order by s.jour), array_agg(s.suivant order by s.jour), max(s.suivant)
    into v_dernier, v_murs, v_jours, v_suivants, v_dernieres_ventes
    from public.jours_ouvres_suivants(v_debut, v_fin) s
   where s.suivant < v_aujourdhui;
  v_dernieres_ventes := coalesce(v_dernieres_ventes, public.jour_ouvre_suivant(v_debut));

  return query
  with calendrier as materialized (
    select k.jour, k.suivant from unnest(v_jours, v_suivants) k(jour, suivant)
  ),
  contacts as materialized (
    select cj.jour, cj.commercial_record_id, cj.bloc, cj.numero_hache, k.suivant
      from public.contacts_joints(v_debut, coalesce(v_dernier, v_debut)) cj
      join calendrier k on k.jour = cj.jour
  ),
  numeros as (
    select cl.telephone_hache, count(*)::int as nb_clients
      from public.airtable_clients cl
     where cl.telephone_hache is not null
     group by cl.telephone_hache
  ),
  -- Ventes C13 rapprochées d'un client (liens vérifiés), ramenées au numéro haché de ce
  -- client : (numéro, commercial, date). Plusieurs clients au même numéro : l'un suffit.
  ventes_numero as materialized (
    select distinct cl.telephone_hache, va.commercial_record_id, va.date_ca
      from public.ventes_attribuees(v_debut, v_dernieres_ventes, v_aujourdhui) va
      join public.client_de_transaction(v_debut, v_dernieres_ventes, v_aujourdhui) ct
        on ct.record_id = va.record_id
      join public.airtable_clients cl on cl.record_id = ct.client_record_id
     where va.vente and va.commercial_record_id is not null and cl.telephone_hache is not null
  ),
  e as (
    select c.jour, c.commercial_record_id, c.bloc, c.numero_hache,
           n.telephone_hache is not null as rapproche,
           coalesce(n.nb_clients, 0) > 1 as partage,
           -- Aucune de ces colonnes n'est nulle : les ventes sont cherchées dans une table de hachage,
           -- au lieu de relire toute leur liste pour chaque contact.
           ((c.numero_hache, c.commercial_record_id, c.jour) in (select v.telephone_hache, v.commercial_record_id, v.date_ca from ventes_numero v)
             or (c.numero_hache, c.commercial_record_id, c.suivant) in (select v.telephone_hache, v.commercial_record_id, v.date_ca from ventes_numero v)) as converti
      from contacts c
      left join numeros n on n.telephone_hache = c.numero_hache
  ),
  personnes as materialized (
    select cm.record_id, cm.hubspot_name, public.bloc_activite(cm.perimetre) as bloc
      from public.airtable_commerciaux cm
     where cm.statut = 'actif' and public.bloc_activite(cm.perimetre) in ('equipe', 'freelances')
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id, p.hubspot_name as nom, bl.ordre,
           count(e.numero_hache)::int as n,
           (count(*) filter (where e.converti))::int as cv,
           (count(*) filter (where not e.rapproche))::int as sc,
           (count(*) filter (where e.partage))::int as pa
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join e on e.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null, bl.ordre + 5,
           count(e.numero_hache)::int,
           (count(*) filter (where e.converti))::int,
           (count(*) filter (where not e.rapproche))::int,
           (count(*) filter (where e.partage))::int
      from blocs bl
      left join e on e.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select p_periode, v_debut, v_fin, v_murs, v_dernier, true, null::text,
         l.bloc, l.ligne, l.record_id, l.nom, l.n, l.cv, l.sc, l.pa,
         public.pourcentage_1(l.cv, l.n), public.pourcentage_1(l.sc, l.n), l.ordre
    from lignes l
   order by l.ordre, l.nom;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clients de l'année écoulée (C23, C46)
-- ---------------------------------------------------------------------------

-- clients_non_appeles : même définition ; seuls les appels vers ces clients sont lus.
create or replace function public.clients_non_appeles(p_maintenant timestamptz default now())
returns table (
  disponible boolean, motif text, annee_reference integer, seuil_jours integer, depuis date, aircall_depuis date, flunter_depuis date,
  couverture_complete boolean, couverture_depuis date, source_limitante text,
  bloc text, ligne text, commercial_record_id text, nom text,
  nb_clients integer, nb_appeles integer, nb_non_appeles integer, nb_jamais_appeles integer, nb_numero_inexploitable integer,
  ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_aujourdhui date := public.jour_paris(p_maintenant);
  v_annee integer := extract(year from public.jour_paris(p_maintenant))::int - 1;
  v_seuil integer := public.reglage('seuil_clients_non_appeles_jours')::int;
  v_motif text;
begin
  select case when r.etat is distinct from 'ok' then 'la liste des clients et de leurs inscriptions n''a pas pu être vérifiée dans Airtable' end
    into v_motif
    from (select 1) x left join public.regle_reinscription r on true;
  if v_motif is not null then
    return query select false, v_motif, v_annee, v_seuil, v_aujourdhui - v_seuil, null::date, null::date, false, null::date, null::text,
                        null::text, null::text, null::text, null::text, 0, 0, 0, 0, 0, 0;
    return;
  end if;

  return query
  with clients as materialized (
    select cr.client_record_id, cr.commercial_record_id, cr.bloc, cl.telephone_hache, cl.dernier_appel_aircall
      from public.clients_reference(v_aujourdhui) cr
      join public.airtable_clients cl on cl.record_id = cr.client_record_id
  ),
  appels as materialized (
    select a.numero_hache, a.dernier
      from public.derniers_appels(p_maintenant, coalesce((select array_agg(distinct x.telephone_hache) from clients x where x.telephone_hache is not null), '{}')) a
  ),
  couverture_sources as (
    select public.jour_paris(pr.aircall) as aircall, public.jour_paris(pr.flunter) as flunter from public.premiers_appels(p_maintenant) pr
  ),
  couverture as (
    select s.aircall, s.flunter,
           case when s.aircall is not null and s.flunter is not null then greatest(s.aircall, s.flunter) end as depuis,
           case when s.aircall is null then 'aircall'
                when s.flunter is null then 'flunter'
                when s.aircall >= s.flunter then 'aircall'
                else 'flunter' end as source_limitante
      from couverture_sources s
  ),
  c as (
    select x.client_record_id, x.commercial_record_id, x.bloc, x.telephone_hache,
           greatest(x.dernier_appel_aircall, d.dernier) as dernier
      from clients x
      left join appels d on d.numero_hache = x.telephone_hache
  ),
  e as (
    select c.*,
           case when c.dernier is not null and v_aujourdhui - public.jour_paris(c.dernier) <= v_seuil then 'appele'
                when c.dernier is not null then 'non_appele'
                when c.telephone_hache is not null then 'jamais'
                else 'inexploitable' end as etat
      from c
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_rattache', 30)
  ),
  lignes as (
    select pa.bloc, 'commercial'::text as ligne, pa.record_id, pa.nom, bl.ordre,
           count(e.client_record_id)::int as n,
           (count(*) filter (where e.etat = 'appele'))::int as ap,
           (count(*) filter (where e.etat = 'non_appele'))::int as na,
           (count(*) filter (where e.etat = 'jamais'))::int as ja,
           (count(*) filter (where e.etat = 'inexploitable'))::int as ix
      from public.personnes_affichees() pa
      join blocs bl on bl.bloc = pa.bloc
      left join e on e.commercial_record_id = pa.record_id
     group by pa.bloc, pa.record_id, pa.nom, bl.ordre
    union all
    select bl.bloc, 'total', null, null, bl.ordre + 5,
           count(e.client_record_id)::int,
           (count(*) filter (where e.etat = 'appele'))::int,
           (count(*) filter (where e.etat = 'non_appele'))::int,
           (count(*) filter (where e.etat = 'jamais'))::int,
           (count(*) filter (where e.etat = 'inexploitable'))::int
      from blocs bl
      left join e on e.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null, 90,
           count(*)::int,
           (count(*) filter (where e.etat = 'appele'))::int,
           (count(*) filter (where e.etat = 'non_appele'))::int,
           (count(*) filter (where e.etat = 'jamais'))::int,
           (count(*) filter (where e.etat = 'inexploitable'))::int
      from e
  )
  select true, null::text, v_annee, v_seuil, v_aujourdhui - v_seuil, cv.aircall, cv.flunter,
         cv.depuis is not null and v_aujourdhui - v_seuil >= cv.depuis, cv.depuis, cv.source_limitante,
         l.bloc, l.ligne, l.record_id, l.nom, l.n, l.ap, l.na, l.ja, l.ix, l.ordre
    from lignes l cross join couverture cv
   order by l.ordre, l.nom;
end;
$$;

-- clients_a_reinscrire_page : même définition ; seuls les appels vers les clients de la page sont lus.
create or replace function public.clients_a_reinscrire_page(
  p_maintenant timestamptz default now(), p_commercial text default null, p_limite integer default 20, p_decalage integer default 0
)
returns table (
  rang integer, nb_total integer, client_record_id text, commercial_record_id text, nom text, bloc text,
  specialite text, montant_reference numeric(12, 2), dernier_appel timestamptz, jours_depuis_appel integer, etat_appel text
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_limite is null or p_limite not between 1 and 200 or p_decalage is null or p_decalage < 0 then
    raise exception 'clients_a_reinscrire_page : page invalide (limite %, décalage %) ; attendu : limite de 1 à 200, décalage positif ou nul', p_limite, p_decalage;
  end if;
  return query
  with c as (
    select (row_number() over (order by cr.montant_reference desc, cr.client_record_id))::int as rang, (count(*) over ())::int as nb_total, cr.*
      from public.clients_reference(public.jour_paris(p_maintenant)) cr
     where not cr.reinscrit and (p_commercial is null or cr.commercial_record_id = p_commercial)
  ),
  p as materialized (
    select c.*, cl.specialite, cl.telephone_hache, cl.dernier_appel_aircall
      from c join public.airtable_clients cl on cl.record_id = c.client_record_id
     where c.rang > p_decalage and c.rang <= p_decalage + p_limite
  )
  select p.rang, p.nb_total, p.client_record_id, p.commercial_record_id, p.nom, p.bloc, nullif(btrim(p.specialite), ''),
         p.montant_reference::numeric(12, 2), x.dernier, public.jour_paris(p_maintenant) - public.jour_paris(x.dernier),
         case when x.dernier is not null then 'appele' when p.telephone_hache is not null then 'jamais' else 'sans_numero' end
    from p
    left join public.derniers_appels(p_maintenant, coalesce((select array_agg(distinct y.telephone_hache) from p y where y.telephone_hache is not null), '{}')) d
      on d.numero_hache = p.telephone_hache
    cross join lateral (select greatest(p.dernier_appel_aircall, d.dernier) as dernier) x
   order by p.rang;
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique ; le serveur lit.
-- ---------------------------------------------------------------------------

revoke all on function
  public.appels_sortants(timestamptz, timestamptz, text[]),
  public.derniers_appels(timestamptz, text[]),
  public.premiers_appels(timestamptz),
  public.jours_ouvres_suivants(date, date)
from public, anon, authenticated, service_role;

grant execute on function
  public.appels_sortants(timestamptz, timestamptz, text[]),
  public.derniers_appels(timestamptz, text[]),
  public.premiers_appels(timestamptz),
  public.jours_ouvres_suivants(date, date)
to service_role;
