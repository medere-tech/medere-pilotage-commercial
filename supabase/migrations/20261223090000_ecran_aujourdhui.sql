-- Lot 9, tranche 9.1a : ce que lira l'écran Aujourd'hui. Fonctions et réglages seulement :
-- seul le plus long trou de l'écran du jour change (C29). Règles : docs/cadrage.md, C28 à C32.
-- Chaque chiffre vient d'une fonction déjà recettée (synthese_semaine, synthese_mois, ca_jour,
-- comparaison_ca, activite_jour, appels_sortants, ventes_attribuees, devis_envoyes,
-- jours_sans_vente, journal des alertes) ; rien n'est recalculé à côté.

-- La production gardait un prénom dans cette description (dépôt nettoyé le 22/12/2026).
comment on table public.reglages is
  'Réglages métier modifiables par la directrice commerciale (page Réglages). Lus par les fonctions des indicateurs.';

-- ---------------------------------------------------------------------------
-- Réglages nouveaux. La page Réglages actuelle ne les reçoit pas (liste_reglages() inchangée) ;
-- le nouvel écran demandera la liste complète par liste_reglages(true).
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('heure_debut_journee', 700, 'heure (HHMM)', 'Début de journée : avant cette heure, un appel ne compte pas dans le plus long trou'),
  ('heure_fin_journee', 1900, 'heure (HHMM)', 'Fin de journée : à partir de cette heure, un appel ou une vente compte « du soir », et le plus long trou n''est plus mesuré'),
  ('seuil_hausse_ca_pct', 20, '%', 'Ce qui va bien : hausse du CA sur la semaine précédente à partir de laquelle elle est signalée');

-- Le début de journée reste avant la fin ; vérifié à la fin de la transaction, comme la
-- fenêtre du brief (les deux heures peuvent changer ensemble).
create function public.verifier_journee() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_debut numeric := (select r.valeur from public.reglages r where r.cle = 'heure_debut_journee');
  v_fin   numeric := (select r.valeur from public.reglages r where r.cle = 'heure_fin_journee');
begin
  if v_debut is null or v_fin is null or v_fin <= v_debut then
    raise exception 'reglages_journee_check : heure_fin_journee (%) doit être postérieure à heure_debut_journee (%)',
      v_fin, v_debut using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger reglages_journee
  after insert or update or delete on public.reglages
  deferrable initially deferred
  for each row execute function public.verifier_journee();

drop function public.liste_reglages();

create function public.liste_reglages(p_tous boolean default false)
  returns table (cle text, valeur numeric, unite text, libelle text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle, r.modifie_le
    from public.reglages r
   where coalesce(p_tous, false) or r.cle not in ('heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_devis_archive_jours')
   order by array_position(array[
             'objectif_equipe_hebdo', 'retard_collecte_heures', 'debut_couverture_n1', 'seuil_decroche_secondes',
             'heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct',
             'heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct',
             'seuil_baisse_n1_pct', 'seuil_devis_jours', 'seuil_devis_archive_jours', 'jours_sans_vente',
             'heure_limite_premier_appel', 'seuil_baisse_activite_pct', 'jours_min_moyenne_activite',
             'delai_expiration_envoi_heures',
             'delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct'
           ]::text[], r.cle) nulls last, r.cle;
$$;

-- ---------------------------------------------------------------------------
-- Ordre des personnes à l'écran
-- ---------------------------------------------------------------------------

-- Équipe puis freelances ; dans un bloc, par nom (« Prénom Nom » dans l'annuaire, donc par
-- prénom), sans tenir compte des accents ni de la casse, quelle que soit la base ; la personne
-- suivie sur le CA seulement est la dernière de l'équipe. Jamais un ordre de performance.
create function public.ordre_personnes()
returns table (commercial_record_id text, nom text, perimetre text, bloc text, rang integer)
  language sql stable security invoker set search_path = ''
as $$
  select c.record_id, c.hubspot_name, c.perimetre, b.bloc,
         (row_number() over (order by b.bloc, c.perimetre = 'equipe_ca_seulement',
                                      translate(public.normaliser_nom(c.hubspot_name), 'àâäáãéèêëîïíôöóõùûüúçñÿ', 'aaaaaeeeeiiioooouuuucny') collate "C",
                                      c.record_id))::int
    from public.airtable_commerciaux c
    cross join lateral (select public.bloc_du_perimetre(c.perimetre) as bloc) b
   where c.statut = 'actif' and b.bloc is not null
   order by 5;
$$;

-- ---------------------------------------------------------------------------
-- Jour ouvré précédent
-- ---------------------------------------------------------------------------

-- Dernier jour ouvré (C6) strictement avant p_jour : même calendrier et même définition que
-- « dernier jour ouvré » du brief (C21).
create function public.jour_ouvre_precedent(p_jour date) returns date
  language sql stable security invoker set search_path = ''
as $$
  select max(o.jour) from public.jours_ouvres(p_jour - 31, p_jour - 1) o;
$$;

create function public.ca_jour_ouvre_precedent(p_jour date default null, p_aujourdhui date default null)
returns table (jour date, ca_equipe numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  )
  select c.jour, c.ca
    from p cross join lateral public.ca_jour(public.jour_ouvre_precedent(coalesce(p_jour, p.auj)), p.auj) c
   where c.bloc = 'equipe' and c.ligne = 'total';
$$;

-- ---------------------------------------------------------------------------
-- Fraîcheur des données, dans les mots de l'écran
-- ---------------------------------------------------------------------------

-- Ventes et devis viennent d'Airtable ; les appels, d'Aircall ET de Flunter : leur date est la
-- plus ancienne des deux, et une seule source en retard suffit (fail-closed). Jamais mise à
-- jour : date null, en retard. Prochaine mise à jour : l'heure pleine suivante (les collectes
-- partent à la minute 0, ADR-003).
create function public.fraicheur_ecran(p_maintenant timestamptz default now())
returns table (donnee text, derniere_mise_a_jour timestamptz, en_retard boolean, prochaine_mise_a_jour timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  with e as (
    select ec.source, ec.derniere_reussite, ec.en_retard from public.etat_collectes(p_maintenant) ec
  ),
  correspondance (donnee, source, ordre) as (
    values ('appels', 'aircall', 1), ('appels', 'flunter', 1), ('ventes', 'airtable', 2), ('devis', 'airtable', 3)
  )
  select c.donnee,
         case when bool_and(e.derniere_reussite is not null) then min(e.derniere_reussite) end,
         bool_or(coalesce(e.en_retard, true)),
         date_trunc('hour', p_maintenant) + interval '1 hour'
    from correspondance c
    left join e on e.source = c.source
   group by c.donnee, c.ordre
   order by c.ordre;
$$;

-- ---------------------------------------------------------------------------
-- C28 : avancement de l'équipe sur la semaine ou le mois
-- ---------------------------------------------------------------------------

-- Lit synthese_semaine ou synthese_mois, et en déduit :
--   jours_ouvres_ecoules = jours ouvrés terminés + aujourd'hui s'il est ouvré et dans la période ;
--   repere_pct           = jours_ouvres_ecoules / jours ouvrés : où l'on devrait être ce soir ;
--   avance               = projection (C11) - objectif ; null sans projection ou sans objectif ;
--   manque_par_jour      = reste à faire / jours ouvrés APRÈS aujourd'hui ; null s'il n'en reste
--                          aucun, ou si rien ne manque ;
--   depassement          = CA - objectif, borné à 0.
-- La projection, elle, ne compte pas aujourd'hui comme un jour terminé (C11, C12 inchangées).
-- Mois : objectif null tant que les objectifs mensuels ne sont pas saisis ; repère disponible.
create function public.avancement_equipe(p_periode text, p_jour date default null, p_aujourdhui date default null)
returns table (
  periode text, debut date, fin date, aujourdhui date, ca_equipe numeric(12, 2), objectif numeric(12, 2),
  atteint_pct numeric(12, 1), reste_a_faire numeric(12, 2), depassement numeric(12, 2),
  jours_ouvres integer, jours_ouvres_ecoules integer, jours_ouvres_restants integer, jours_ouvres_apres integer,
  repere_pct numeric(12, 1), repere_montant numeric(12, 2), projection numeric(12, 2), projection_disponible_le date,
  avance numeric(12, 2), manque_par_jour numeric(12, 2), dernier_jour_ouvre date, feries jsonb
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_periode is null or p_periode not in ('semaine', 'mois') then
    raise exception 'avancement_equipe : période inconnue « % »', p_periode;
  end if;
  return query
  with s as (
    select x.lundi as debut, x.dimanche as fin, x.aujourdhui, x.ca_equipe, x.objectif, x.reste_a_faire, x.jours_ouvres_semaine as n,
           x.jours_ouvres_termines as termines, x.jours_ouvres_restants as restants, x.projection, x.projection_disponible_le
      from public.synthese_semaine(p_jour, p_aujourdhui) x where p_periode = 'semaine'
    union all
    select x.debut, x.fin, x.aujourdhui, x.ca_equipe, null, null, x.jours_ouvres_periode,
           x.jours_ouvres_termines, x.jours_ouvres_restants, x.projection, x.projection_disponible_le
      from public.synthese_mois(p_jour, p_aujourdhui) x where p_periode = 'mois'
  ),
  j as (
    select s.*, (public.est_jour_ouvre(s.aujourdhui) and s.aujourdhui between s.debut and s.fin)::int as du_jour from s
  )
  select p_periode, j.debut, j.fin, j.aujourdhui, j.ca_equipe, j.objectif::numeric(12, 2),
         public.pourcentage_1(j.ca_equipe, j.objectif), j.reste_a_faire::numeric(12, 2),
         greatest(j.ca_equipe - j.objectif, 0)::numeric(12, 2),
         j.n, j.termines + j.du_jour, j.restants, j.restants - j.du_jour,
         public.pourcentage_1(j.termines + j.du_jour, j.n),
         case when j.n > 0 then (floor(j.objectif * 100 * (j.termines + j.du_jour) / j.n + 0.5) / 100)::numeric(12, 2) end,
         j.projection, j.projection_disponible_le,
         (j.projection - j.objectif)::numeric(12, 2),
         case when j.restants - j.du_jour > 0 and j.reste_a_faire > 0
              then (floor(j.reste_a_faire * 100 / (j.restants - j.du_jour) + 0.5) / 100)::numeric(12, 2) end,
         (select max(o.jour) from public.jours_ouvres(j.debut, j.fin) o),
         coalesce((select jsonb_agg(jsonb_build_object('jour', f.jour, 'libelle', f.libelle) order by f.jour)
                     from generate_series(extract(year from j.debut)::int, extract(year from j.fin)::int) a(annee)
                     cross join lateral public.jours_feries(a.annee) f
                    where f.jour between j.debut and j.fin and extract(isodow from f.jour) <= 5), '[]'::jsonb)
    from j;
end;
$$;

-- ---------------------------------------------------------------------------
-- C29 : début du plus long trou, et personne du plus long trou
-- ---------------------------------------------------------------------------

-- activite_jour : même définition (lot 8 bis), plus l'heure de Paris à laquelle le plus long
-- trou commence (fin du dernier appel avant lui). Trous égaux : le premier. Trou nul : pas d'heure.
-- Journée de travail (décision du 22/12/2026) : le trou ne se mesure qu'entre deux appels
-- commencés de heure_debut_journee (incluse) à heure_fin_journee (exclue), heure de Paris. Un
-- appel hors de cette plage reste compté partout ailleurs, mais n'ouvre ni ne ferme un trou.
drop function public.activite_jour(date);

create function public.activite_jour(p_jour date default null)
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
  trous as (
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

-- La personne du plus long trou de chaque bloc : lit activite_jour. À égalité : le trou qui
-- commence le premier, puis l'ordre de l'écran. Aucun trou dans le bloc : aucune ligne.
create function public.plus_long_trou_jour(p_jour date default null)
returns table (bloc text, commercial_record_id text, nom text, duree_secondes integer, debut text)
  language sql stable security invoker set search_path = ''
as $$
  select x.bloc, x.commercial_record_id, x.nom, x.plus_long_trou_secondes, x.plus_long_trou_debut
    from (
      select a.*, row_number() over (partition by a.bloc order by a.plus_long_trou_secondes desc, a.plus_long_trou_debut, o.rang) as place
        from public.activite_jour(p_jour) a
        join public.ordre_personnes() o on o.commercial_record_id = a.commercial_record_id
       where a.ligne = 'commercial' and a.plus_long_trou_secondes > 0
    ) x
   where x.place = 1
   order by x.ordre;
$$;

-- ---------------------------------------------------------------------------
-- C30 : colonne « soir et week-end »
-- ---------------------------------------------------------------------------

-- Appels (sortants, doublons retirés) et ventes (C13) hors de la journée de travail, comptés
-- dans leur jour réel :
--   week-end = samedi ou dimanche, toute la journée ;
--   soir     = un autre jour, à partir de heure_fin_journee (incluse), heure de Paris, jusqu'à
--              minuit. Jamais compté deux fois.
-- L'heure d'une vente est celle de la création de sa transaction, le jour de sa date CA ; créée
-- un autre jour, son heure ne dit rien : elle n'est pas « du soir ». Montants : somme des
-- ventes, désinscriptions non déduites. Personne suivie sur le CA seulement : appels null.
create function public.soir_week_end(p_debut date, p_fin date, p_aujourdhui date default null)
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, appels_soir integer, appels_week_end integer,
  duree_soir_secondes integer, duree_week_end_secondes integer, ventes_soir integer, ventes_week_end integer,
  montant_soir numeric(12, 2), montant_week_end numeric(12, 2), heure_fin_journee text, rang integer
)
  language sql stable security invoker set search_path = ''
as $$
  with r as (
    select public.reglage('heure_fin_journee')::int as limite
  ),
  personnes as (
    select o.*, o.perimetre <> 'equipe_ca_seulement' as suivi_appels from public.ordre_personnes() o
  ),
  appels as (
    select a.commercial_record_id, a.duree_conversation, extract(isodow from public.jour_paris(a.debut)) >= 6 as week_end,
           extract(isodow from public.jour_paris(a.debut)) < 6 and public.heure_paris_hhmm(a.debut) >= r.limite as soir
      from r
      cross join lateral public.appels_sortants(p_debut::timestamp at time zone 'Europe/Paris', (p_fin + 1)::timestamp at time zone 'Europe/Paris') a
      join personnes p on p.commercial_record_id = a.commercial_record_id and p.suivi_appels
     where a.doublon_de is null
  ),
  ventes as (
    select v.commercial_record_id, v.montant_final, extract(isodow from v.date_ca) >= 6 as week_end,
           extract(isodow from v.date_ca) < 6 and coalesce(public.jour_paris(t.cree_le) = v.date_ca and public.heure_paris_hhmm(t.cree_le) >= r.limite, false) as soir
      from r
      cross join lateral public.ventes_attribuees(p_debut, p_fin, coalesce(p_aujourdhui, public.aujourdhui_paris())) v
      join public.airtable_transactions t on t.record_id = v.record_id
     where v.vente and v.commercial_record_id is not null
  ),
  par_personne as (
    select p.bloc, p.commercial_record_id, p.nom, p.rang, p.suivi_appels, a.*, v.*
      from personnes p
      cross join lateral (
        select (count(*) filter (where x.soir))::int as a_soir, (count(*) filter (where x.week_end))::int as a_we,
               coalesce(sum(x.duree_conversation) filter (where x.soir), 0) as d_soir, coalesce(sum(x.duree_conversation) filter (where x.week_end), 0) as d_we
          from appels x where x.commercial_record_id = p.commercial_record_id
      ) a
      cross join lateral (
        select (count(*) filter (where x.soir))::int as v_soir, (count(*) filter (where x.week_end))::int as v_we,
               coalesce(sum(x.montant_final) filter (where x.soir), 0) as m_soir, coalesce(sum(x.montant_final) filter (where x.week_end), 0) as m_we
          from ventes x where x.commercial_record_id = p.commercial_record_id
      ) v
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.commercial_record_id, p.nom,
           case when p.suivi_appels then p.a_soir end as a_soir, case when p.suivi_appels then p.a_we end as a_we,
           case when p.suivi_appels then p.d_soir end as d_soir, case when p.suivi_appels then p.d_we end as d_we,
           p.v_soir, p.v_we, p.m_soir, p.m_we, p.rang, 0 as total
      from par_personne p
    union all
    select b.bloc, 'total', null, null, coalesce(sum(p.a_soir), 0)::int, coalesce(sum(p.a_we), 0)::int, coalesce(sum(p.d_soir), 0), coalesce(sum(p.d_we), 0),
           coalesce(sum(p.v_soir), 0)::int, coalesce(sum(p.v_we), 0)::int, coalesce(sum(p.m_soir), 0), coalesce(sum(p.m_we), 0), null, 1
      from (values ('equipe'), ('freelances')) b(bloc)
      left join par_personne p on p.bloc = b.bloc
     group by b.bloc
  )
  select l.bloc, l.ligne, l.commercial_record_id, l.nom, l.a_soir, l.a_we, round(l.d_soir)::int, round(l.d_we)::int,
         l.v_soir, l.v_we, l.m_soir::numeric(12, 2), l.m_we::numeric(12, 2),
         to_char(make_time(r.limite / 100, r.limite % 100, 0), 'HH24:MI'), l.rang
    from lignes l cross join r
   order by l.bloc, l.total, l.rang;
$$;

-- ---------------------------------------------------------------------------
-- C31 : « À traiter » et « Ce qui va bien »
-- ---------------------------------------------------------------------------

-- Une ligne par personne de l'équipe (motifs réunis), puis une ligne pour les devis. Aucune
-- règle nouvelle : les seuils et les définitions sont ceux des alertes (C18, C27).
--   urgent      jours_sans_vente     série en cours d'au moins le réglage, absences retirées ;
--                                    une vente aujourd'hui la retire ;
--               premier_appel_tardif, activite_en_baisse : alertes déclenchées du journal, sur
--                                    le dernier jour ouvré (évaluées au brief du matin) ;
--   a_relancer  devis_a_relancer     devis envoyés de l'équipe depuis plus de seuil_devis_jours,
--                                    hors devis archivés (C33), en une seule ligne ;
--   non_verifie ventes_en_retard, appels_en_retard : données en retard, rien n'est affirmé ;
--               appels_non_verifies  jour ouvré, alertes d'appels pas encore évaluées.
-- Dernier jour ouvré = journée spéciale (C34) : aucun motif d'appels, rien à vérifier.
-- retour : premier jour ouvré après le congé d'une personne absente aujourd'hui.
create function public.a_traiter(p_maintenant timestamptz default now())
returns table (categorie text, commercial_record_id text, nom text, retour date, motifs jsonb, ordre integer)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select d.jour, d.precedent, exists (select 1 from public.journees_speciales s where s.jour = d.precedent) as speciale
      from (select public.jour_paris(p_maintenant) as jour, public.jour_ouvre_precedent(public.jour_paris(p_maintenant)) as precedent) d
  ),
  f as (
    select bool_or(x.en_retard) filter (where x.donnee = 'ventes') as ventes_en_retard,
           bool_or(x.en_retard) filter (where x.donnee = 'appels') as appels_en_retard
      from public.fraicheur_ecran(p_maintenant) x
  ),
  faits as (
    select s.commercial_record_id, 1 as place, 'jours_sans_vente'::text as regle,
           jsonb_build_object('nb_jours', s.nb_jours, 'derniere_vente', s.derniere_vente) as valeurs
      from j cross join f cross join lateral public.jours_sans_vente(j.jour, true) s
     where not f.ventes_en_retard and s.bloc = 'equipe' and s.nb_jours >= public.reglage('jours_sans_vente')
       and not exists (select 1 from public.ventes_attribuees(j.jour, j.jour, j.jour) v
                        where v.vente and v.commercial_record_id = s.commercial_record_id)
    union all
    select a.commercial_record_id, case a.regle when 'premier_appel_tardif' then 2 else 3 end, a.regle, a.valeurs
      from j cross join f join public.alertes a on a.periode_debut = j.precedent
     where not f.appels_en_retard and not j.speciale and a.declenchee and a.regle in ('premier_appel_tardif', 'activite_en_baisse')
  ),
  personnes as (
    select 'urgent'::text as categorie, o.commercial_record_id, o.nom,
           (select public.jour_ouvre_suivant(ab.au) from public.absences ab
             where ab.commercial_record_id = o.commercial_record_id and j.jour between ab.du and ab.au) as retour,
           jsonb_agg(jsonb_build_object('regle', x.regle, 'valeurs', x.valeurs) order by x.place) as motifs,
           min(x.place) * 1000 + o.rang as ordre
      from j cross join faits x
      join public.ordre_personnes() o on o.commercial_record_id = x.commercial_record_id and o.bloc = 'equipe'
     group by o.commercial_record_id, o.nom, o.rang, j.jour
  ),
  relances as (
    select count(*)::int as nb, coalesce(sum(d.montant_final), 0)::numeric(12, 2) as montant,
           max(d.anciennete) as age
      from f cross join public.devis_envoyes(p_maintenant) d
     where not f.ventes_en_retard and not d.archive and d.bloc = 'equipe'
       and p_maintenant - d.cree_le > make_interval(days => public.reglage('seuil_devis_jours')::int)
  ),
  seuls (categorie, regle, valeurs, ordre) as (
    select 'a_relancer', 'devis_a_relancer',
           jsonb_build_object('nb', r.nb, 'montant', r.montant, 'anciennete_max_jours', r.age, 'seuil_jours', public.reglage('seuil_devis_jours')::int), 5000
      from relances r where r.nb > 0
    union all
    select 'non_verifie', 'ventes_en_retard', '{}'::jsonb, 6000 from f where f.ventes_en_retard
    union all
    select 'non_verifie', 'appels_en_retard', '{}'::jsonb, 6001 from f where f.appels_en_retard
    union all
    select 'non_verifie', 'appels_non_verifies', jsonb_build_object('jour', j.precedent), 6002
      from j cross join f
     where not f.appels_en_retard and not j.speciale and public.est_jour_ouvre(j.jour)
       and not exists (select 1 from public.alertes a where a.regle = 'premier_appel_tardif' and a.periode_debut = j.precedent)
  )
  select p.categorie, p.commercial_record_id, p.nom, p.retour, p.motifs, p.ordre from personnes p
  union all
  select s.categorie, null, null, null, jsonb_build_array(jsonb_build_object('regle', s.regle, 'valeurs', s.valeurs)), s.ordre from seuls s
   order by 6;
$$;

-- Trois faits au plus, dans cet ordre : objectif de la semaine atteint par l'équipe ; objectif
-- du mois atteint par une personne (s'il est saisi) ; CA en hausse d'au moins
-- seuil_hausse_ca_pct sur la semaine précédente, à nombre de jours ouvrés terminés égal (C15) :
-- l'équipe, puis les personnes par gain en euros. Ventes en retard : aucun fait.
create function public.ce_qui_va_bien(p_maintenant timestamptz default now())
returns table (fait text, commercial_record_id text, nom text, valeurs jsonb, ordre integer)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select public.jour_paris(p_maintenant) as jour
     where not (select x.en_retard from public.fraicheur_ecran(p_maintenant) x where x.donnee = 'ventes')
  ),
  faits as (
    select 'objectif_semaine_equipe'::text as fait, null::text as id, null::text as nom,
           jsonb_build_object('ca', a.ca_equipe, 'objectif', a.objectif, 'atteint_pct', a.atteint_pct) as valeurs, 1 as place, 0::numeric as gain, 0 as rang
      from j cross join lateral public.avancement_equipe('semaine', j.jour, j.jour) a
     where a.objectif > 0 and a.ca_equipe >= a.objectif
    union all
    select 'objectif_mois_personne', o.commercial_record_id, o.nom,
           jsonb_build_object('ca', m.ca, 'objectif', m.objectif, 'atteint_pct', public.pourcentage_1(m.ca, m.objectif)), 2, 0, o.rang
      from j cross join lateral public.ca_mois(j.jour, j.jour) m
      join public.ordre_personnes() o on o.commercial_record_id = m.commercial_record_id
     where m.bloc = 'equipe' and m.objectif > 0 and m.ca >= m.objectif
    union all
    select 'hausse_semaine', c.commercial_record_id, c.nom,
           jsonb_build_object('ca', c.ca, 'ca_reference', c.ca_reference, 'ecart', c.ecart, 'ecart_pct', c.ecart_pct, 'jours', c.k),
           case c.ligne when 'total' then 3 else 4 end, c.ecart, coalesce(o.rang, 0)
      from j cross join lateral public.comparaison_ca('semaine_precedente', j.jour, j.jour) c
      left join public.ordre_personnes() o on o.commercial_record_id = c.commercial_record_id
     where c.bloc = 'equipe' and c.disponible and c.ca_reference > 0
       and c.ecart * 100 >= c.ca_reference * public.reglage('seuil_hausse_ca_pct')
  )
  select f.fait, f.id, f.nom, f.valeurs, (row_number() over (order by f.place, f.gain desc, f.rang))::int
    from faits f
   order by 5
   limit 3;
$$;

-- ---------------------------------------------------------------------------
-- C32 : constat du jour. La première condition vraie gagne.
-- ---------------------------------------------------------------------------

--   donnees_en_retard        ventes ou appels en retard : aucun jugement ;
--   objectif_atteint         CA de la semaine >= objectif ;
--   projection_suffisante    projection >= objectif ;
--   projection_insuffisante  projection < objectif ;
--   ca_du_jour               pas de projection (premier jour ouvré) ou pas d'objectif.
-- La phrase est écrite par src/lib/constats/phrases.ts, sans aucun calcul.
create function public.constat_aujourdhui(p_maintenant timestamptz default now())
returns table (code text, valeurs jsonb)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select public.jour_paris(p_maintenant) as jour
  ),
  f as (
    select bool_or(x.en_retard) filter (where x.donnee = 'ventes') as ventes, bool_or(x.en_retard) filter (where x.donnee = 'appels') as appels,
           max(x.derniere_mise_a_jour) filter (where x.donnee = 'ventes') as ventes_le, max(x.derniere_mise_a_jour) filter (where x.donnee = 'appels') as appels_le,
           max(x.prochaine_mise_a_jour) as prochaine
      from public.fraicheur_ecran(p_maintenant) x
  )
  select case when f.ventes or f.appels then 'donnees_en_retard'
              when a.objectif > 0 and a.ca_equipe >= a.objectif then 'objectif_atteint'
              when a.objectif > 0 and a.avance >= 0 then 'projection_suffisante'
              when a.objectif > 0 and a.avance < 0 then 'projection_insuffisante'
              else 'ca_du_jour' end,
         jsonb_build_object('jour', j.jour, 'ca_jour', c.ca, 'avancement', to_jsonb(a),
                            'ventes_en_retard', f.ventes, 'appels_en_retard', f.appels, 'ventes_le', f.ventes_le, 'appels_le', f.appels_le,
                            'prochaine_mise_a_jour', f.prochaine)
    from j
    cross join f
    cross join lateral public.avancement_equipe('semaine', j.jour, j.jour) a
    join lateral public.ca_jour(j.jour, j.jour) c on c.bloc = 'equipe' and c.ligne = 'total';
$$;

-- Pastille du menu : alertes déclenchées aujourd'hui (jour de Paris). Les devis entrés dans le
-- brief comptent pour une alerte, comme dans le message reçu ; ni brief, ni stock initial.
create function public.nb_alertes_du_jour(p_maintenant timestamptz default now())
returns table (jour date, nb integer)
  language sql stable security invoker set search_path = ''
as $$
  select public.jour_paris(p_maintenant),
         (count(*) filter (where a.regle <> 'devis_non_signe') + (count(*) filter (where a.regle = 'devis_non_signe') > 0)::int)::int
    from public.alertes a
   where a.declenchee and a.regle <> 'brief_matin' and a.statut_envoi <> 'etat_initial'
     and public.jour_paris(a.evaluee_le) = public.jour_paris(p_maintenant);
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, lecture par le serveur seul.
-- ---------------------------------------------------------------------------

revoke all on function
  public.liste_reglages(boolean), public.ordre_personnes(), public.jour_ouvre_precedent(date), public.ca_jour_ouvre_precedent(date, date),
  public.fraicheur_ecran(timestamptz), public.avancement_equipe(text, date, date), public.activite_jour(date), public.plus_long_trou_jour(date),
  public.soir_week_end(date, date, date), public.a_traiter(timestamptz), public.ce_qui_va_bien(timestamptz),
  public.constat_aujourdhui(timestamptz), public.nb_alertes_du_jour(timestamptz)
from public, anon, authenticated;

grant execute on function
  public.liste_reglages(boolean), public.ordre_personnes(), public.jour_ouvre_precedent(date), public.ca_jour_ouvre_precedent(date, date),
  public.fraicheur_ecran(timestamptz), public.avancement_equipe(text, date, date), public.activite_jour(date), public.plus_long_trou_jour(date),
  public.soir_week_end(date, date, date), public.a_traiter(timestamptz), public.ce_qui_va_bien(timestamptz),
  public.constat_aujourdhui(timestamptz), public.nb_alertes_du_jour(timestamptz)
to service_role;
