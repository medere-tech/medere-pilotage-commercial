-- Lot 8 : année glissante des clients (C17 et C23 amendées) et conversion appel décroché
-- vers vente (C26). Décisions de Déthié du 18/12/2026.
--
--   C17  « client de l'année N-1 » = client dont la somme des « Frais » des inscriptions
--        datées de N-1 est strictement positive : EXACTEMENT la définition du rollup
--        « Total inscriptions » de Clients (relevée le 21/12/2026 par l'API de schéma :
--        lien Clients › Inscriptions, champ agrégé « Frais », filtre date ≥ 1er janvier ET
--        date ≤ 31 décembre, heure de Paris, aucune condition sur le montant ; agrégation
--        par somme vérifiée client par client par la recette). Réinscrit = au moins une
--        inscription datée de N non désinscrite (inchangé). N = année de la date du jour à
--        Paris : aucune année n'est écrite ici ; le rollup n'est plus stocké.
--   C23  même population (clients de N-1), même dernier appel ; l'année est rendue pour
--        les libellés de l'écran.
--   C26  conversion appel décroché → vente (contacts_joints, jour_ouvre_suivant,
--        conversion_appels).
-- Une seule implémentation par indicateur : appels_sortants, activite_jour (définition
-- des contacts joints, gardée par un test d'égalité), ventes_attribuees (C13),
-- client_de_transaction (liens vérifiés du lot 6), jours_ouvres (C6), bornes_periode,
-- pourcentage_1 sont réutilisées, jamais recopiées.

-- ---------------------------------------------------------------------------
-- 1. Données : montant des inscriptions, plus de rollup stocké, numéros de tous les clients
-- ---------------------------------------------------------------------------

drop function public.clients_non_appeles(timestamptz);
drop function public.clients_a_reinscrire_liste();
drop function public.clients_a_reinscrire();
drop function public.clients_reference();

-- « Frais » de l'inscription, le champ que le rollup agrège (lu dans le schéma par la
-- collecte) : la colonne existe depuis le socle (numeric(12, 2)) mais n'était pas remplie.
comment on column public.airtable_inscriptions.date_inscription is
  'Date de l''inscription au sens du filtre du rollup « Total inscriptions » de Clients (champ lu dans le schéma à chaque collecte).';
comment on column public.airtable_inscriptions.frais is
  'Montant de l''inscription : le champ que le rollup « Total inscriptions » de Clients agrège (lu dans le schéma à chaque collecte).';

-- Le rollup n'est plus lu : la somme est recalculée depuis les inscriptions (C17 amendée).
alter table public.airtable_clients
  drop column total_inscriptions_2025;

-- ADR-006 amendée : le numéro de TOUS les clients est haché (jointure de C26 sur ce haché).
create index airtable_clients_telephone_hache_idx on public.airtable_clients (telephone_hache) where telephone_hache is not null;

-- La règle lue dans le schéma ne porte plus d'année : seulement « ok » ou le motif.
alter table public.regle_reinscription
  drop constraint regle_reinscription_coherence,
  drop column annee_reference,
  add constraint regle_reinscription_coherence check ((etat = 'ok') = (motif is null));

-- ---------------------------------------------------------------------------
-- 2. Rapprochement des inscriptions limité aux années lues
-- ---------------------------------------------------------------------------

-- Les inscriptions ne sont plus rapprochées sur toute la table : au 1er janvier, celles de
-- l'année qui sort de la fenêtre lue (N-2) cesseraient d'être lues d'un coup, et le
-- garde-fou de 1 % ferait échouer chaque collecte. Elles restent en base, hors de tout
-- calcul (chaque indicateur filtre par année ou passe par un lien relu à chaque collecte).
create or replace function public.rapprocher_ids(p_table text, p_ids text[]) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_existantes integer;
  v_a_supprimer integer;
  v_maximum integer;
begin
  if p_table not in ('airtable_transactions', 'airtable_devis', 'airtable_commerciaux', 'airtable_clients', 'airtable_desinscriptions') then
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

-- Supprime les inscriptions non relues DANS LA FENÊTRE LUE : date nulle ou année ≥
-- p_annee_min (N-1). Même garde-fou de 1 % que rapprocher_ids, sur cette fenêtre.
create function public.rapprocher_inscriptions(p_ids text[], p_annee_min integer) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_existantes integer;
  v_a_supprimer integer;
  v_maximum integer;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'rapprocher_inscriptions : lecture vide, aucune suppression';
  end if;
  if p_annee_min is null then
    raise exception 'rapprocher_inscriptions : année minimale absente, aucune suppression';
  end if;
  select count(*) into v_existantes
    from public.airtable_inscriptions i
   where i.date_inscription is null or extract(year from i.date_inscription) >= p_annee_min;
  select count(*) into v_a_supprimer
    from public.airtable_inscriptions i
   where (i.date_inscription is null or extract(year from i.date_inscription) >= p_annee_min)
     and not (i.record_id = any (p_ids));
  v_maximum := greatest(5, floor(v_existantes * 0.01)::int);
  if v_a_supprimer > v_maximum then
    raise exception 'rapprocher_inscriptions (années ≥ %) : % suppressions sur % lignes refusées (maximum %)',
      p_annee_min, v_a_supprimer, v_existantes, v_maximum;
  end if;
  delete from public.airtable_inscriptions i
   where (i.date_inscription is null or extract(year from i.date_inscription) >= p_annee_min)
     and not (i.record_id = any (p_ids));
  return v_a_supprimer;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. C17 amendée : clients de N-1 et réinscription en N, N = année de p_aujourdhui
-- ---------------------------------------------------------------------------

-- Chaque client de N-1 (somme des « Frais » de ses inscriptions datées de N-1 > 0), le
-- montant de cette somme, son commercial (« Propriétaire du contact » rapproché comme
-- deal_closer, sinon « non rattaché ») et s'il est réinscrit en N. Une inscription liée à
-- zéro ou plusieurs clients n'est rattachée à aucun (C17, signalée par la collecte).
-- Vide si la règle n'est pas « ok » (fail-closed).
create function public.clients_reference(p_aujourdhui date)
returns table (client_record_id text, montant_reference numeric, commercial_record_id text, nom text, bloc text, reinscrit boolean)
  language sql stable security invoker set search_path = ''
as $$
  with regle as (
    select 1 from public.regle_reinscription rr where rr.etat = 'ok'
  ),
  annee as (
    select extract(year from p_aujourdhui)::int as n
  ),
  n1 as (
    select i.client_record_id, sum(i.frais) as montant
      from public.airtable_inscriptions i
      cross join annee a
     where i.client_record_id is not null
       and i.date_inscription between make_date(a.n - 1, 1, 1) and make_date(a.n - 1, 12, 31)
     group by i.client_record_id
    having sum(i.frais) > 0
  )
  select n1.client_record_id, n1.montant, ra.record_id, ra.nom, coalesce(ra.bloc, 'non_rattache'),
         exists (
           select 1 from public.airtable_inscriptions i
            cross join annee a
            where i.client_record_id = n1.client_record_id
              and i.desinscrite = false
              and i.date_inscription between make_date(a.n, 1, 1) and make_date(a.n, 12, 31)
         )
    from n1
    cross join regle
    join public.airtable_clients c on c.record_id = n1.client_record_id
    left join public.commerciaux_rattachables() ra on ra.cle = public.normaliser_nom(c.proprietaire_contact);
$$;

-- Synthèse par commercial affiché (même à 0), par bloc et au total ; annee_reference = N-1.
-- Règle non vérifiée : une seule ligne, disponible = faux, avec le motif.
create function public.clients_a_reinscrire(p_aujourdhui date default null)
returns table (
  disponible boolean, motif text, annee_reference integer, bloc text, ligne text, commercial_record_id text, nom text,
  nb_clients integer, nb_reinscrits integer, nb_a_reinscrire integer, montant_reference numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with jour as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as j
  ),
  r as (
    select (select rr.etat = 'ok' from public.regle_reinscription rr) as ok,
           (select rr.motif from public.regle_reinscription rr) as motif,
           (select extract(year from jour.j)::int - 1 from jour) as annee
  ),
  c as (
    select cr.* from jour cross join lateral public.clients_reference(jour.j) cr
  ),
  personnes as (
    select cm.record_id, cm.hubspot_name, public.bloc_du_perimetre(cm.perimetre) as bloc
      from public.airtable_commerciaux cm
     where cm.statut = 'actif' and public.bloc_du_perimetre(cm.perimetre) is not null
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_rattache', 30)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id, p.hubspot_name as nom,
           count(c.*)::int as n, (count(*) filter (where c.reinscrit))::int as re,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0) as m, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join c on c.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(c.*)::int, (count(*) filter (where c.reinscrit))::int,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0), bl.ordre + 5
      from blocs bl
      left join c on c.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null,
           count(*)::int, (count(*) filter (where c.reinscrit))::int,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0), 90
      from c
  )
  select true, null::text, r.annee, l.bloc, l.ligne, l.record_id, l.nom, l.n, l.re, l.n - l.re, l.m::numeric(12, 2), l.ordre
    from lignes l cross join r
   where coalesce(r.ok, false)
  union all
  select false, coalesce(r.motif, 'règle de réinscription jamais vérifiée par la collecte Airtable'), null::int,
         null, null, null, null, 0, 0, 0, null::numeric(12, 2), 0
    from r
   where not coalesce(r.ok, false)
  order by 12, 7;
$$;

-- Liste d'action : clients de N-1 pas encore réinscrits en N. Identifiant d'enregistrement
-- et montant de référence SEULEMENT (ADR-006).
create function public.clients_a_reinscrire_liste(p_aujourdhui date default null)
returns table (client_record_id text, commercial_record_id text, nom text, bloc text, montant_reference numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  select c.client_record_id, c.commercial_record_id, c.nom, c.bloc, c.montant_reference::numeric(12, 2)
    from public.clients_reference(coalesce(p_aujourdhui, public.aujourdhui_paris())) c
   where not c.reinscrit
   order by case c.bloc when 'equipe' then 1 when 'freelances' then 2 else 3 end, c.nom, c.montant_reference desc, c.client_record_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. C23 amendée : clients de N-1 non appelés (corps du lot 6, population de C17 amendée)
-- ---------------------------------------------------------------------------

create function public.clients_non_appeles(p_maintenant timestamptz default now())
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
  select case when r.etat is distinct from 'ok' then coalesce(r.motif, 'règle C17 jamais vérifiée par la collecte Airtable') end
    into v_motif
    from (select 1) x left join public.regle_reinscription r on true;
  if v_motif is not null then
    return query select false, v_motif, v_annee, v_seuil, v_aujourdhui - v_seuil, null::date, null::date, false, null::date, null::text,
                        null::text, null::text, null::text, null::text, 0, 0, 0, 0, 0, 0;
    return;
  end if;

  return query
  with appels as materialized (
    select a.source, a.numero_hache, a.debut
      from public.appels_sortants('-infinity'::timestamptz, p_maintenant) a
     where a.doublon_de is null
  ),
  couverture_sources as (
    select public.jour_paris(min(a.debut) filter (where a.source in ('aircall', 'aircall_hubspot'))) as aircall,
           public.jour_paris(min(a.debut) filter (where a.source = 'flunter')) as flunter
      from appels a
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
  derniers as (
    select a.numero_hache, max(a.debut) as dernier from appels a where a.numero_hache is not null group by a.numero_hache
  ),
  c as (
    select cr.client_record_id, cr.commercial_record_id, cr.bloc, cl.telephone_hache,
           nullif(greatest(coalesce(cl.dernier_appel_aircall, '-infinity'), coalesce(d.dernier, '-infinity')), '-infinity') as dernier
      from public.clients_reference(v_aujourdhui) cr
      join public.airtable_clients cl on cl.record_id = cr.client_record_id
      left join derniers d on d.numero_hache = cl.telephone_hache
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

-- Libellé du réglage C23 sans année (la valeur et son journal ne changent pas : le
-- déclencheur du journal ne suit que « valeur »).
update public.reglages
   set libelle = 'Clients de l''année écoulée non appelés depuis plus de ce nombre de jours (C23, seuil de départ à ajuster)'
 where cle = 'seuil_clients_non_appeles_jours';

-- ---------------------------------------------------------------------------
-- 5. C26 : conversion appel décroché → vente
-- ---------------------------------------------------------------------------

-- Premier jour ouvré (C6 : lundi au vendredi, fériés exclus) strictement après p_jour.
-- Même calendrier que partout ailleurs (jours_ouvres). Aucun jour ouvré dans les 15 jours
-- suivants : erreur visible (ne peut arriver qu'avec un calendrier faux).
create function public.jour_ouvre_suivant(p_jour date) returns date
  language plpgsql stable security invoker set search_path = ''
as $$
declare
  v date;
begin
  select min(j.jour) into v from public.jours_ouvres(p_jour + 1, p_jour + 15) j;
  if v is null then
    raise exception 'jour_ouvre_suivant(%) : aucun jour ouvré dans les 15 jours suivants', p_jour;
  end if;
  return v;
end;
$$;

-- Contacts joints (définition de l'écran quotidien, activite_jour) : par jour de Paris et
-- par commercial, les numéros hachés distincts des appels sortants décrochés (durée de
-- conversation strictement supérieure au réglage « seuil_decroche_secondes », C4), après
-- dédoublonnage C3, Aircall et Flunter confondus ; numéro illisible (haché nul) exclu.
-- Commerciaux des blocs d'activité seulement (« CA seulement » exclu, C7 ; freelances, C8).
-- L'égalité avec activite_jour.contacts_uniques est gardée par un test.
create function public.contacts_joints(p_debut date, p_fin date)
returns table (jour date, commercial_record_id text, bloc text, numero_hache text)
  language sql stable security invoker set search_path = ''
as $$
  with seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  )
  select distinct public.jour_paris(a.debut), a.commercial_record_id, public.bloc_activite(c.perimetre), a.numero_hache
    from seuil s
    cross join lateral public.appels_sortants(p_debut::timestamp at time zone 'Europe/Paris',
                                              (p_fin + 1)::timestamp at time zone 'Europe/Paris') a
    join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
   where a.doublon_de is null
     and a.numero_hache is not null
     and coalesce(a.duree_conversation > s.secondes, false)
     and c.statut = 'actif'
     and public.bloc_activite(c.perimetre) in ('equipe', 'freelances');
$$;

-- Taux de conversion d'une semaine (lundi au dimanche) ou d'un mois calendaire, par
-- commercial et par bloc (équipe, freelances ; pas de total commun : freelances à part).
--   contact   = (commercial, jour J, numéro haché) de contacts_joints ;
--   converti  = un client dont le numéro haché est celui du contact (plusieurs clients au
--               même numéro : l'un suffit) a une vente C13 (ventes_attribuees) attribuée au
--               même commercial (deal_closer, C2), datée J ou jour_ouvre_suivant(J) ; le
--               client d'une vente vient des liens vérifiés (client_de_transaction) ;
--               toute vente compte, réinscription comprise ; un devis n'a pas de client ;
--   sans client : numéro d'aucun client : dans la base, jamais converti ;
--   maturité  : J compte seulement si jour_ouvre_suivant(J) < aujourd'hui (Paris) ;
--   total d'un bloc = somme des contacts de ses commerciaux (un même numéro joint par deux
--   commerciaux est deux contacts, chacun jugé sur ses propres ventes).
-- Taux et part à une décimale, demi vers le haut (pourcentage_1) ; aucun contact : null.
-- Fail-closed : règle C17 ou liens transaction → client non vérifiés, ou aucun numéro de
-- client haché en base : une seule ligne, disponible = faux, avec le motif.
create function public.conversion_appels(p_periode text, p_jour date default null, p_maintenant timestamptz default now())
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
begin
  if p_periode is null or p_periode not in ('semaine', 'mois') then
    raise exception 'conversion_appels : période « % » refusée (semaine ou mois ; pas de taux au jour)', p_periode;
  end if;
  select b.debut, b.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui)) b;

  select case when r.etat is distinct from 'ok' then 'règle C17 : ' || coalesce(r.motif, 'jamais vérifiée par la collecte Airtable') end
    into v_motif
    from (select 1) x left join public.regle_reinscription r on true;
  if v_motif is null then
    select case when l.etat is distinct from 'ok' then 'liens transaction → client : ' || coalesce(l.motif, 'jamais vérifiés par la collecte Airtable') end
      into v_motif
      from (select 1) x left join public.regle_liens_clients l on true;
  end if;
  if v_motif is null and not exists (select 1 from public.airtable_clients cl where cl.telephone_hache is not null) then
    v_motif := 'aucun numéro de client haché en base (PHONE_HASH_SECRET absent de la collecte Airtable, ou clients jamais collectés)';
  end if;
  if v_motif is not null then
    return query select p_periode, v_debut, v_fin, 0, null::date, false, v_motif,
                        null::text, null::text, null::text, null::text, 0, 0, 0, 0, null::numeric(12, 1), null::numeric(12, 1), 0;
    return;
  end if;

  -- Jours mûrs : un préfixe de la période (jour_ouvre_suivant est croissant).
  select max(d::date), count(*)::int into v_dernier, v_murs
    from generate_series(v_debut::timestamp, v_fin::timestamp, interval '1 day') d
   where public.jour_ouvre_suivant(d::date) < v_aujourdhui;

  return query
  with calendrier as materialized (
    -- Jour ouvré suivant de chaque jour mûr, calculé une fois par jour (pas par contact).
    select d::date as jour, public.jour_ouvre_suivant(d::date) as suivant
      from generate_series(v_debut::timestamp, coalesce(v_dernier, v_debut)::timestamp, interval '1 day') d
     where v_dernier is not null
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
      from public.ventes_attribuees(v_debut, public.jour_ouvre_suivant(coalesce(v_dernier, v_debut)), v_aujourdhui) va
      join public.client_de_transaction(v_debut, public.jour_ouvre_suivant(coalesce(v_dernier, v_debut)), v_aujourdhui) ct
        on ct.record_id = va.record_id
      join public.airtable_clients cl on cl.record_id = ct.client_record_id
     where va.vente and va.commercial_record_id is not null and cl.telephone_hache is not null
  ),
  e as (
    select c.jour, c.commercial_record_id, c.bloc, c.numero_hache,
           n.telephone_hache is not null as rapproche,
           coalesce(n.nb_clients, 0) > 1 as partage,
           exists (
             select 1
               from ventes_numero v
              where v.telephone_hache = c.numero_hache
                and v.commercial_record_id = c.commercial_record_id
                and v.date_ca in (c.jour, c.suivant)
           ) as converti
      from contacts c
      left join numeros n on n.telephone_hache = c.numero_hache
  ),
  personnes as (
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
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on function public.declencher_alertes() from service_role;

grant execute on function
  public.rapprocher_ids(text, text[]),
  public.rapprocher_inscriptions(text[], integer),
  public.clients_reference(date),
  public.clients_a_reinscrire(date),
  public.clients_a_reinscrire_liste(date),
  public.clients_non_appeles(timestamptz),
  public.jour_ouvre_suivant(date),
  public.contacts_joints(date, date),
  public.conversion_appels(text, date, timestamptz)
to service_role;
