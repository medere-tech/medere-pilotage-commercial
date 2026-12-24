-- Correctif du 24/12/2026 : le brief du matin n'est pas parti, evaluer_alertes dépassant les
-- 8 secondes que l'API accorde à une requête. Mêmes règles, mêmes résultats, sans répétition.
--
-- Cause : activite_jour recalculait le plus long trou de tout le monde pour CHAQUE appel du
-- jour (sous-requête « trous » relue par la jointure). Défaut déjà présent au lot 8 bis, rendu
-- environ 2,5 fois plus cher par le lot 9.1a (heure de début du trou). alertes_activite (lot
-- 8 bis) appelle activite_jour une fois par jour ouvré, sur 28 jours : dix secondes.
--
-- « create or replace » : signatures et droits inchangés.

-- activite_jour : même définition (lot 9.1a) ; « trous » est calculé une seule fois.
create or replace function public.activite_jour(p_jour date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text,
  heure_premier_appel text, heure_dernier_appel text, nb_appels integer, duree_totale_secondes integer,
  nb_decroches integer, taux_decroche_pct numeric(5, 1), contacts_uniques integer, plus_long_trou_secondes integer,
  seuil_decroche_secondes numeric(12, 2), ordre integer, premier_appel_le timestamptz,
  plus_long_trou_debut text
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
  trous as materialized (
    select distinct on (x.commercial_record_id) x.commercial_record_id,
           round(greatest(extract(epoch from (x.debut - x.fin_precedente)), 0))::int as trou, x.fin_precedente as depuis
      from (
        select a.commercial_record_id, a.debut,
               max(a.fin) over (partition by a.commercial_record_id order by a.debut, a.fin
                                rows between unbounded preceding and 1 preceding) as fin_precedente
          from appels a
         where public.heure_paris_hhmm(a.debut) >= public.reglage('heure_debut_journee')
           and public.heure_paris_hhmm(a.debut) < public.reglage('heure_fin_journee')
      ) x
     where x.fin_precedente is not null
     order by x.commercial_record_id, greatest(extract(epoch from (x.debut - x.fin_precedente)), 0) desc, x.fin_precedente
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
           t.trou, bl.ordre, case when t.trou > 0 then t.depuis end as depuis
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join appels a on a.commercial_record_id = p.record_id
      left join trous t on t.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, t.trou, t.depuis, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           min(a.debut), max(a.debut), count(a.debut)::int,
           coalesce(round(sum(a.duree_conversation)), 0)::int,
           count(*) filter (where a.decroche)::int,
           count(distinct a.numero_hache) filter (where a.decroche)::int,
           null::int, bl.ordre + 5, null::timestamptz
      from blocs bl
      left join appels a on a.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select b.jour, l.bloc, l.ligne, l.commercial_record_id, l.nom,
         to_char(l.premier at time zone 'Europe/Paris', 'HH24:MI'),
         to_char(l.dernier at time zone 'Europe/Paris', 'HH24:MI'),
         l.nb, l.duree, l.decroches,
         case when l.nb > 0 then round(100.0 * l.decroches / l.nb, 1)::numeric(5, 1) end,
         l.contacts, l.trou, s.secondes::numeric(12, 2), l.ordre, l.premier,
         to_char(l.depuis at time zone 'Europe/Paris', 'HH24:MI')
    from lignes l cross join bornes b cross join seuil s
   order by l.ordre, l.nom;
$$;

-- alertes_activite : mêmes règles (C18, C27, C34 ; lots 8 bis et 9.1a) ; les appels des 28 jours
-- et du jour évalué sont lus en une seule fois, puis comptés par personne et par jour de Paris.
-- Même compte que activite_jour (appels sortants, doublons retirés), gardé par un test.
create or replace function public.alertes_activite(p_jour date)
returns table (
  jour date, commercial_record_id text, nom text, etat text, absence_du date, absence_au date, retour date,
  nb_appels integer, premier_appel_le timestamptz, heure_premier_appel text, heure_limite text, premier_appel_tardif boolean,
  jours_retenus integer, total_appels_retenus integer, moyenne_appels numeric(8, 1), seuil_pct numeric(12, 2), jours_min integer,
  activite_evaluee boolean, activite_en_baisse boolean, motif_activite text, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with reg as (
    select public.reglage('heure_limite_premier_appel')::int as limite,
           public.reglage('seuil_baisse_activite_pct') as seuil,
           public.reglage('jours_min_moyenne_activite')::int as jmin
  ),
  personnes as (
    select c.record_id, c.hubspot_name as nom, row_number() over (order by c.hubspot_name, c.record_id)::int as ordre
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_activite(c.perimetre) = 'equipe'
  ),
  par_jour as materialized (
    select a.commercial_record_id, public.jour_paris(a.debut) as jour, count(*)::int as nb, min(a.debut) as premier
      from public.appels_sortants((p_jour - 28)::timestamp at time zone 'Europe/Paris', (p_jour + 1)::timestamp at time zone 'Europe/Paris') a
     where a.doublon_de is null and a.commercial_record_id is not null
     group by 1, 2
  ),
  du_jour as (
    select p.record_id as commercial_record_id, p.nom, coalesce(j.nb, 0) as nb_appels, j.premier as premier_appel_le, p.ordre
      from personnes p
      left join par_jour j on j.commercial_record_id = p.record_id and j.jour = p_jour
  ),
  ouvres as materialized (
    select o.jour from public.jours_ouvres_activite(p_jour - 28, p_jour - 1) o
  ),
  absents as materialized (
    select x.commercial_record_id, x.jour from public.jours_absence(p_jour - 28, p_jour - 1) x
  ),
  historique as materialized (
    select j.commercial_record_id, count(*)::int as jours, sum(j.nb)::int as total
      from par_jour j
     where j.jour in (select o.jour from ouvres o)
       and not exists (select 1 from absents x where x.commercial_record_id = j.commercial_record_id and x.jour = j.jour)
     group by j.commercial_record_id
  ),
  e as (
    select d.*, ab.du, ab.au,
           case when ab.id is not null then 'absent' when d.nb_appels = 0 then 'sans_appel' else 'present' end as etat,
           coalesce(h.jours, 0) as jours, coalesce(h.total, 0) as total,
           make_time(reg.limite / 100, reg.limite % 100, 0) as limite, reg.seuil, reg.jmin
      from du_jour d
      cross join reg
      left join public.absences ab on ab.commercial_record_id = d.commercial_record_id and p_jour between ab.du and ab.au
      left join historique h on h.commercial_record_id = d.commercial_record_id
  )
  select p_jour, e.commercial_record_id, e.nom, e.etat, e.du, e.au,
         case when e.au is not null then public.jour_ouvre_suivant(e.au) end,
         e.nb_appels, e.premier_appel_le,
         to_char(e.premier_appel_le at time zone 'Europe/Paris', 'HH24:MI:SS'),
         to_char(e.limite, 'HH24:MI'),
         case when e.etat = 'present' then (e.premier_appel_le at time zone 'Europe/Paris')::time > e.limite end,
         e.jours, e.total,
         case when e.jours > 0 then (floor(e.total * 10.0 / e.jours + 0.5) / 10)::numeric(8, 1) end,
         e.seuil::numeric(12, 2), e.jmin,
         e.etat = 'present' and e.jours >= e.jmin,
         case when e.etat = 'present' and e.jours >= e.jmin
              then e.nb_appels::numeric * 100 * e.jours <= e.total::numeric * (100 - e.seuil) end,
         case when e.etat = 'absent' then format('absent ce jour-là (absence du %s au %s)', to_char(e.du, 'DD/MM/YYYY'), to_char(e.au, 'DD/MM/YYYY'))
              when e.etat = 'sans_appel' then 'aucun appel passé ce jour-là'
              when e.jours < e.jmin then format('non évaluée : %s sur 28 jours, minimum %s', case when e.jours > 1 then e.jours || ' jours retenus' else e.jours || ' jour retenu' end, e.jmin) end,
         e.ordre
    from e
   order by e.ordre;
$$;
