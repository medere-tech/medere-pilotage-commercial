-- Lot 9, tranche 9.2b : réponses à la question Q36 (docs/cadrage.md, C37 et C38, décisions du 23/12/2026).
-- Deux fonctions redéfinies, mêmes colonnes et mêmes droits ; aucune table, aucune donnée modifiée.
-- La mi-mois (C42, moitié des jours ouvrés) ne change pas. Le repère de l'équipe non plus.

-- ---------------------------------------------------------------------------
-- C37 : statut et repère d'une personne sur les seuls jours ouvrés terminés
-- ---------------------------------------------------------------------------

-- Même définition que la tranche 9.2a, sauf pour une personne :
--   repere_pct  part des jours ouvrés TERMINÉS (l'équipe garde la journée en cours, C28) ;
--   statut      CA affiché, face à ce repère ; aucun si la personne est absente tous les jours
--               ouvrés terminés.
create or replace function public.avancement_par_personne(p_periode text, p_jour date default null, p_aujourdhui date default null)
returns table (
  debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_ventes integer, panier_moyen numeric(12, 2),
  objectif numeric(12, 2), atteint_pct numeric(12, 1), reste_a_faire numeric(12, 2), manque_par_jour numeric(12, 2),
  repere_pct numeric(12, 1), statut text, projection numeric(12, 2), avance numeric(12, 2),
  jours_absence integer, conge_jusquau date, retour date, rang integer
)
  language sql stable security invoker set search_path = ''
as $$
  with a as materialized (
    select x.* from public.avancement_equipe(p_periode, p_jour, p_aujourdhui) x
  ),
  j as (
    select a.jours_ouvres as total, a.jours_ouvres_ecoules as ecoules, a.jours_ouvres - a.jours_ouvres_restants as termines,
           a.jours_ouvres_apres as apres, a.fin < a.aujourdhui as finie from a
  ),
  absences as (
    select x.commercial_record_id, count(*)::int as nb, count(*) filter (where x.jour < a.aujourdhui)::int as nb_termines
      from a
      cross join lateral public.jours_absence(a.debut, least(a.fin, a.aujourdhui)) x
     where public.est_jour_ouvre(x.jour)
     group by x.commercial_record_id
  ),
  lignes as (
    select v.*, o.rang, coalesce(ab.nb, 0) as absents, coalesce(ab.nb_termines, 0) as absents_termines,
           case when v.ligne = 'commercial' then ob.objectif when v.bloc = 'equipe' then a.objectif end as but,
           pr.projection as fin_prevue
      from a
      cross join lateral public.ventes_par_ligne(a.debut, a.fin, a.aujourdhui) v
      left join public.ordre_personnes() o on o.commercial_record_id = v.commercial_record_id
      left join lateral public.objectifs_periode(a.debut, a.fin) ob on ob.commercial_record_id = v.commercial_record_id
      left join lateral public.projection_lignes(a.debut, a.fin, a.aujourdhui) pr
        on pr.bloc = v.bloc and pr.ligne = v.ligne and pr.commercial_record_id is not distinct from v.commercial_record_id
      left join absences ab on ab.commercial_record_id = v.commercial_record_id
  )
  select a.debut, a.fin, l.bloc, l.ligne, l.commercial_record_id, l.nom, l.perimetre, l.ca, l.ca_week_end, l.nb_ventes, l.panier_moyen,
         l.but, public.pourcentage_1(l.ca, l.but), case when l.but is not null then greatest(l.but - l.ca, 0) end::numeric(12, 2),
         case when j.apres > 0 and l.but > l.ca then (floor((l.but - l.ca) * 100 / j.apres + 0.5) / 100)::numeric(12, 2) end,
         case when l.ligne = 'commercial' then public.pourcentage_1(j.termines, j.total) else a.repere_pct end,
         case when l.ligne = 'commercial' and j.termines > 0 and l.absents_termines >= j.termines then null
              else public.statut_objectif(l.ca, l.but, case when l.ligne = 'commercial' then j.termines else j.ecoules end, j.termines, j.total, j.finie) end,
         l.fin_prevue, (l.fin_prevue - l.but)::numeric(12, 2),
         case when l.ligne = 'commercial' then l.absents end, c.au, case when c.au is not null then public.jour_ouvre_suivant(c.au) end, l.rang
    from lignes l
    cross join a
    cross join j
    left join public.absences c on c.commercial_record_id = l.commercial_record_id and a.aujourdhui between c.du and c.au and a.aujourdhui between a.debut and a.fin
   order by l.ordre, l.rang;
$$;

-- ---------------------------------------------------------------------------
-- C38 : premier appel à surveiller = heure moyenne après l'heure limite de l'alerte
-- ---------------------------------------------------------------------------

-- Même définition que la tranche 9.2a, sauf le premier appel : signalé quand son heure moyenne est
-- strictement après heure_limite_premier_appel, à la seconde, comme l'alerte « premier appel
-- tardif » (C18). Appels et durée restent comparés à la moyenne de l'équipe.
create or replace function public.rythme_appels_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, jours_ouvres_termines integer, bloc text, ligne text, commercial_record_id text, nom text,
  jours_retenus integer, jours_absence integer, appels_par_jour numeric(8, 1), duree_par_jour_secondes integer, premier_appel text,
  appels_a_surveiller boolean, duree_a_surveiller boolean, premier_appel_a_surveiller boolean, rang integer
)
  language sql stable security invoker set search_path = ''
as $$
  with m as materialized (
    select x.*, o.rang,
           x.appels_jours_ouvres::numeric / nullif(greatest(x.jours_retenus, 0), 0) as appels,
           x.duree_jours_ouvres_secondes::numeric / nullif(greatest(x.jours_retenus, 0), 0) as duree
      from public.moyennes_activite_semaine(p_jour, p_aujourdhui) x
      join public.ordre_personnes() o on o.commercial_record_id = x.commercial_record_id
  ),
  equipe as (
    select avg(m.appels) as appels, avg(m.duree) as duree, avg(m.premier_appel_moyen_secondes) as premier from m where m.bloc = 'equipe'
  ),
  r as (
    select public.reglage('seuil_ecart_net_pct') as seuil, floor(public.reglage('heure_limite_premier_appel') / 100) * 3600 + (public.reglage('heure_limite_premier_appel')::int % 100) * 60 as limite
  )
  select m.lundi, m.dimanche, m.jours_ouvres_termines, m.bloc, 'commercial', m.commercial_record_id, m.nom, m.jours_retenus, m.jours_absence,
         m.appels_par_jour, m.duree_par_jour_secondes, m.heure_moyenne_premier_appel,
         case when m.bloc = 'equipe' and e.appels > 0 then m.appels * 100 <= e.appels * (100 - r.seuil) end,
         case when m.bloc = 'equipe' and e.duree > 0 then m.duree * 100 <= e.duree * (100 - r.seuil) end,
         case when m.bloc = 'equipe' then m.premier_appel_moyen_secondes > r.limite end,
         m.rang
    from m cross join equipe e cross join r
  union all
  select b.lundi, b.dimanche, b.n, 'equipe', 'moyenne', null, null, null, null,
         (floor(e.appels * 10 + 0.5) / 10)::numeric(8, 1), floor(e.duree + 0.5)::int,
         to_char(make_interval(secs => floor(e.premier + 0.5)::double precision), 'HH24:MI'), null, null, null, null
    from equipe e
    cross join (select min(m.lundi) as lundi, min(m.dimanche) as dimanche, min(m.jours_ouvres_termines) as n from m) b
   order by 4, 5, 16;
$$;

-- ---------------------------------------------------------------------------
-- Libellés des réglages concernés
-- ---------------------------------------------------------------------------

update public.reglages r set libelle = v.libelle
  from (values
    ('seuil_statut_retard_pct', 'Statut d''une personne : à partir de cette part de son repère « Un peu en retard », en dessous « Décroche »'),
    ('seuil_ecart_net_pct', 'À surveiller, nombre d''appels et temps au téléphone : écart avec la moyenne de l''équipe à partir duquel une personne est signalée'),
    ('heure_limite_premier_appel', 'Premier appel tardif : après cette heure, heure de Paris (alerte du matin et « à surveiller » de la semaine)')
  ) as v(cle, libelle)
 where r.cle = v.cle;
