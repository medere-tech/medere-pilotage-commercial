-- Lot 9, tranche 9.2a : ce que liront Semaine en cours, Mois en cours et Historique. Règles :
-- docs/cadrage.md, C35 à C42. Fonctions, réglages et saisie des objectifs seulement : aucun
-- écran n'appelle encore les fonctions nouvelles, et rien ne change tant qu'aucun objectif
-- mensuel n'est saisi. Les chiffres viennent des fonctions déjà recettées.

-- ---------------------------------------------------------------------------
-- Réglages nouveaux
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('seuil_mi_mois_pct', 50, '%', 'Alerte de mi-mois : part de l''objectif du mois sous laquelle un commercial est signalé'),
  ('seuil_statut_retard_pct', 75, '%', 'Face au repère du jour : à partir de cette part « Un peu en retard », en dessous « Décroche »'),
  ('seuil_ecart_net_pct', 20, '%', 'À surveiller : écart avec la moyenne de l''équipe à partir duquel une personne est signalée'),
  ('seuil_jour_decroche_pct', 70, '%', 'Jour qui décroche : part du rythme de l''objectif sous laquelle un jour ouvré est signalé');

create or replace function public.liste_reglages(p_tous boolean default false)
  returns table (cle text, valeur numeric, unite text, libelle text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle, r.modifie_le
    from public.reglages r
   where coalesce(p_tous, false) or r.cle not in ('heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_devis_archive_jours',
                                              'seuil_mi_mois_pct', 'seuil_statut_retard_pct', 'seuil_ecart_net_pct', 'seuil_jour_decroche_pct')
   order by array_position(array[
             'objectif_equipe_hebdo', 'retard_collecte_heures', 'debut_couverture_n1', 'seuil_decroche_secondes',
             'heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_statut_retard_pct', 'seuil_jour_decroche_pct', 'seuil_ecart_net_pct',
             'heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct', 'seuil_mi_mois_pct',
             'seuil_baisse_n1_pct', 'seuil_devis_jours', 'seuil_devis_archive_jours', 'jours_sans_vente',
             'heure_limite_premier_appel', 'seuil_baisse_activite_pct', 'jours_min_moyenne_activite',
             'delai_expiration_envoi_heures',
             'delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct'
           ]::text[], r.cle) nulls last, r.cle;
$$;

-- ---------------------------------------------------------------------------
-- C35 : objectifs mensuels, saisie et journal
-- ---------------------------------------------------------------------------

-- Table vide en production (vérifié le 23/12/2026). Un objectif à 0 n'a pas de sens : ne pas
-- en avoir, c'est ne pas en saisir.
alter table public.objectifs_mensuels
  drop constraint objectifs_mensuels_montant_check,
  add constraint objectifs_mensuels_montant_check check (montant > 0);

comment on table public.objectifs_mensuels is
  'Objectif de CA mensuel par commercial de l''équipe (C35), saisi dans les Réglages et journalisé dans reglages_journal.';

alter table public.reglages_journal
  add column objectif_avant jsonb,
  add column objectif_apres jsonb,
  drop constraint reglages_journal_objet_check,
  add constraint reglages_journal_objet_check check (
    (objet = 'reglage' and ancienne_valeur is not null and nouvelle_valeur is not null and action is null
       and absence_id is null and commercial_record_id is null and absence_avant is null and absence_apres is null
       and journee_id is null and journee_avant is null and journee_apres is null and objectif_avant is null and objectif_apres is null)
    or (objet = 'absence' and cle = 'absence' and ancienne_valeur is null and nouvelle_valeur is null
       and action in ('ajout', 'modification', 'suppression') and absence_id is not null and commercial_record_id is not null
       and (absence_avant is null) = (action = 'ajout') and (absence_apres is null) = (action = 'suppression')
       and journee_id is null and journee_avant is null and journee_apres is null and objectif_avant is null and objectif_apres is null)
    or (objet = 'journee' and cle = 'journee' and ancienne_valeur is null and nouvelle_valeur is null
       and action in ('ajout', 'modification', 'suppression') and journee_id is not null
       and (journee_avant is null) = (action = 'ajout') and (journee_apres is null and objectif_avant is null and objectif_apres is null) = (action = 'suppression')
       and absence_id is null and commercial_record_id is null and absence_avant is null and absence_apres is null
       and objectif_avant is null and objectif_apres is null)
    or (objet = 'objectif' and cle = 'objectif' and ancienne_valeur is null and nouvelle_valeur is null
       and action in ('ajout', 'modification', 'suppression') and commercial_record_id is not null
       and (objectif_avant is null) = (action = 'ajout') and (objectif_apres is null) = (action = 'suppression')
       and absence_id is null and absence_avant is null and absence_apres is null
       and journee_id is null and journee_avant is null and journee_apres is null)
  );

comment on table public.reglages_journal is
  'Journal immuable des modifications des réglages (lot 7), des absences (lot 8 bis), des journées spéciales et des objectifs mensuels (lot 9) : qui, quand, quoi, avant, après.';

create function public.journaliser_objectif() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.reglages_journal (cle, objet, action, commercial_record_id, objectif_avant, objectif_apres, auteur)
  values ('objectif', 'objectif',
          case tg_op when 'INSERT' then 'ajout' when 'UPDATE' then 'modification' else 'suppression' end,
          case when tg_op = 'DELETE' then old.commercial_record_id else new.commercial_record_id end,
          case when tg_op <> 'INSERT' then jsonb_build_object('commercial_record_id', old.commercial_record_id, 'mois', old.mois, 'montant', old.montant) end,
          case when tg_op <> 'DELETE' then jsonb_build_object('commercial_record_id', new.commercial_record_id, 'mois', new.mois, 'montant', new.montant) end,
          coalesce(nullif(btrim(current_setting('pilotage.auteur_reglage', true)), ''), 'SQL : ' || session_user));
  return null;
end;
$$;

create trigger objectifs_mensuels_journalises_ajout_suppression after insert or delete on public.objectifs_mensuels
  for each row execute function public.journaliser_objectif();
create trigger objectifs_mensuels_journalises_modification after update on public.objectifs_mensuels
  for each row when ((old.commercial_record_id, old.mois, old.montant) is distinct from (new.commercial_record_id, new.mois, new.montant))
  execute function public.journaliser_objectif();

create function public.poser_auteur_objectif(p_auteur text) returns void
  language plpgsql security invoker set search_path = ''
as $$
begin
  if p_auteur is null or length(btrim(p_auteur)) = 0 then
    raise exception 'objectif mensuel : auteur absent' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('pilotage.auteur_reglage', btrim(p_auteur), true);
end;
$$;

-- Saisie ou modification : un seul objectif par personne et par mois. p_mois : premier du mois.
-- Équipe seulement : les freelances sont hors objectifs (C8).
create function public.enregistrer_objectif(p_auteur text, p_commercial text, p_mois date, p_montant numeric) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_objectif(p_auteur);
  if not exists (select 1 from public.ordre_personnes() o where o.commercial_record_id = p_commercial and o.bloc = 'equipe') then
    raise exception 'objectif mensuel : % n''est pas un commercial actif de l''équipe', p_commercial using errcode = 'invalid_parameter_value';
  end if;
  insert into public.objectifs_mensuels as o (commercial_record_id, mois, montant) values (p_commercial, p_mois, p_montant)
  on conflict (commercial_record_id, mois) do update set montant = excluded.montant, modifie_le = now()
   where o.montant is distinct from excluded.montant;
end;
$$;

create function public.supprimer_objectif(p_auteur text, p_commercial text, p_mois date) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_objectif(p_auteur);
  delete from public.objectifs_mensuels o where o.commercial_record_id = p_commercial and o.mois = p_mois;
  if not found then
    raise exception 'objectif mensuel de % pour % introuvable : rien n''a été supprimé', p_commercial, p_mois using errcode = 'no_data_found';
  end if;
end;
$$;

-- Le mois à saisir : toute l'équipe, dans l'ordre de l'écran ; montant null = pas saisi.
create function public.liste_objectifs(p_mois date default null)
returns table (mois date, commercial_record_id text, nom text, montant numeric(12, 2), modifie_le timestamptz, rang integer)
  language sql stable security invoker set search_path = ''
as $$
  select m.mois, p.commercial_record_id, p.nom, o.montant, o.modifie_le, p.rang
    from (select date_trunc('month', coalesce(p_mois, public.aujourdhui_paris())::timestamp)::date as mois) m
    cross join public.ordre_personnes() p
    left join public.objectifs_mensuels o on o.commercial_record_id = p.commercial_record_id and o.mois = m.mois
   where p.bloc = 'equipe'
   order by p.rang;
$$;

drop function public.journal_reglages(integer);

create function public.journal_reglages(p_limite integer)
  returns table (
    id bigint, objet text, action text, cle text, libelle text, unite text, ancienne_valeur numeric, nouvelle_valeur numeric,
    absence_avant jsonb, absence_apres jsonb, auteur text, modifie_le timestamptz, journee_avant jsonb, journee_apres jsonb,
    objectif_avant jsonb, objectif_apres jsonb
  )
  language sql stable security invoker set search_path = ''
as $$
  select j.id, j.objet, j.action, j.cle,
         case j.objet when 'absence' then 'Absence : ' || coalesce(c.hubspot_name, j.commercial_record_id)
                      when 'journee' then 'Journée spéciale'
                      when 'objectif' then 'Objectif du mois : ' || coalesce(c.hubspot_name, j.commercial_record_id)
                      else coalesce(r.libelle, j.cle || ' (réglage supprimé)') end,
         case when j.objet = 'reglage' then coalesce(r.unite, '') else '' end,
         j.ancienne_valeur, j.nouvelle_valeur, j.absence_avant, j.absence_apres, j.auteur, j.modifie_le, j.journee_avant, j.journee_apres,
         j.objectif_avant, j.objectif_apres
    from public.reglages_journal j
    left join public.reglages r on j.objet = 'reglage' and r.cle = j.cle
    left join public.airtable_commerciaux c on j.objet in ('absence', 'objectif') and c.record_id = j.commercial_record_id
   order by j.modifie_le desc, j.id desc
   limit greatest(coalesce(p_limite, 50), 0);
$$;

-- ---------------------------------------------------------------------------
-- C35 : objectif d'une personne sur une période, objectif du mois de l'équipe
-- ---------------------------------------------------------------------------

-- Objectif du mois ramené aux jours ouvrés (C6) de la période : pour chaque mois touché,
-- objectif × jours ouvrés de la période dans ce mois ÷ jours ouvrés du mois ; un seul arrondi au
-- centime, à la fin. Mois entier : l'objectif saisi. Un mois sans jour ouvré dans la période ne
-- compte pas ; un mois utile sans objectif saisi : null, jamais 0 ni un objectif partiel.
-- Absences et journées spéciales : sans effet (C27, C34).
create function public.objectifs_periode(p_debut date, p_fin date)
returns table (commercial_record_id text, nom text, rang integer, objectif numeric(12, 2), mois_sans_objectif integer)
  language sql stable security invoker set search_path = ''
as $$
  with mois as (
    select date_trunc('month', o.jour::timestamp)::date as mois, count(*)::int as part
      from public.jours_ouvres(p_debut, p_fin) o group by 1
  ),
  parts as (
    select m.mois, m.part, (select count(*) from public.jours_ouvres(m.mois, (m.mois + interval '1 month')::date - 1))::int as total from mois m
  )
  select p.commercial_record_id, p.nom, p.rang,
         case when count(x.mois) > 0 and count(o.montant) = count(x.mois)
              then (floor(sum(o.montant * 100 * x.part / x.total) + 0.5) / 100)::numeric(12, 2) end,
         (count(x.mois) - count(o.montant))::int
    from public.ordre_personnes() p
    left join parts x on true
    left join public.objectifs_mensuels o on o.commercial_record_id = p.commercial_record_id and o.mois = x.mois
   where p.bloc = 'equipe'
   group by p.commercial_record_id, p.nom, p.rang
   order by p.rang;
$$;

-- Objectif du mois de l'équipe : somme des objectifs de toute l'équipe. S'il en manque un seul,
-- null : une somme partielle ferait croire l'objectif atteint.
create function public.objectif_equipe_mois(p_mois date)
returns table (mois date, objectif numeric(12, 2), nb_saisis integer, nb_personnes integer)
  language sql stable security invoker set search_path = ''
as $$
  select date_trunc('month', p_mois::timestamp)::date,
         case when count(*) > 0 and count(l.montant) = count(*) then sum(l.montant)::numeric(12, 2) end,
         count(l.montant)::int, count(*)::int
    from public.liste_objectifs(p_mois) l;
$$;

-- avancement_equipe (C28) : même définition ; le mois lit maintenant l'objectif de l'équipe.
create or replace function public.avancement_equipe(p_periode text, p_jour date default null, p_aujourdhui date default null)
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
    select x.debut, x.fin, x.aujourdhui, x.ca_equipe, o.objectif, case when o.objectif is not null then greatest(o.objectif - x.ca_equipe, 0) end, x.jours_ouvres_periode,
           x.jours_ouvres_termines, x.jours_ouvres_restants, x.projection, x.projection_disponible_le
      from public.synthese_mois(p_jour, p_aujourdhui) x cross join lateral public.objectif_equipe_mois(x.debut) o where p_periode = 'mois'
  ),
  j as (
    select s.*, (public.est_jour_ouvre(s.aujourdhui) and s.aujourdhui between s.debut and s.fin)::int as du_jour from s
  )
  select p_periode, j.debut, j.fin, j.aujourdhui, j.ca_equipe, j.objectif::numeric(12, 2),
         public.pourcentage_1(j.ca_equipe, j.objectif), j.reste_a_faire::numeric(12, 2),
         case when j.objectif is not null then greatest(j.ca_equipe - j.objectif, 0) end::numeric(12, 2),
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
-- C11, C12 : la projection, pour l'équipe et pour chaque personne. Une seule implémentation.
-- ---------------------------------------------------------------------------

-- Même règle que projection_equipe (définition au lot 4), appliquée à chaque ligne : personnes
-- affichées, équipe, freelances. La somme des projections arrondies peut différer de celle de
-- l'équipe de quelques centimes : chaque ligne n'est arrondie qu'une fois.
create function public.projection_lignes(p_debut date, p_fin date, p_aujourdhui date)
returns table (
  bloc text, ligne text, commercial_record_id text,
  jours_ouvres_periode integer, jours_ouvres_termines integer, jours_ouvres_restants integer,
  ca_jours_termines numeric(12, 2), ca_jours_ouvres_termines numeric(12, 2), rythme numeric(12, 2),
  projection numeric(12, 2), projection_disponible_le date
)
  language sql stable security invoker set search_path = ''
as $$
  with jours as (
    select count(*)::int as periode,
           count(*) filter (where o.jour < p_aujourdhui)::int as termines,
           count(*) filter (where o.jour >= p_aujourdhui)::int as restants,
           min(o.jour) as premier
      from public.jours_ouvres(p_debut, p_fin) o
  ),
  ventes as materialized (
    select v.bloc, v.commercial_record_id, (v.montant_final * 100)::bigint as c, public.est_jour_ouvre(v.date_ca) as ouvre
      from public.ca_attribue(p_debut, p_fin, p_aujourdhui) v
     where v.date_ca < p_aujourdhui and v.bloc in ('equipe', 'freelances')
  ),
  cles as (
    select o.bloc, 'commercial'::text as ligne, o.commercial_record_id from public.ordre_personnes() o
    union all
    select b.bloc, 'total', null from (values ('equipe'), ('freelances')) b(bloc)
  ),
  centimes as (
    select k.bloc, k.ligne, k.commercial_record_id,
           coalesce(sum(v.c), 0)::bigint as termines, coalesce(sum(v.c) filter (where v.ouvre), 0)::bigint as ouvres_termines
      from cles k
      left join ventes v on v.bloc = k.bloc and (k.ligne = 'total' or v.commercial_record_id = k.commercial_record_id)
     group by k.bloc, k.ligne, k.commercial_record_id
  )
  select c.bloc, c.ligne, c.commercial_record_id, j.periode, j.termines, j.restants,
         (c.termines / 100.0)::numeric(12, 2),
         (c.ouvres_termines / 100.0)::numeric(12, 2),
         case when j.termines > 0
              then (floor(c.ouvres_termines::numeric / j.termines + 0.5) / 100)::numeric(12, 2) end,
         case when j.termines > 0
              then ((c.termines + floor(c.ouvres_termines::numeric * j.restants / j.termines + 0.5)) / 100)::numeric(12, 2) end,
         j.premier + 1
    from jours j cross join centimes c;
$$;

create or replace function public.projection_equipe(p_debut date, p_fin date, p_aujourdhui date)
returns table (
  jours_ouvres_periode integer, jours_ouvres_termines integer, jours_ouvres_restants integer,
  ca_jours_termines numeric(12, 2), ca_jours_ouvres_termines numeric(12, 2), rythme numeric(12, 2),
  projection numeric(12, 2), projection_disponible_le date
)
  language sql stable security invoker set search_path = ''
as $$
  select l.jours_ouvres_periode, l.jours_ouvres_termines, l.jours_ouvres_restants, l.ca_jours_termines,
         l.ca_jours_ouvres_termines, l.rythme, l.projection, l.projection_disponible_le
    from public.projection_lignes(p_debut, p_fin, p_aujourdhui) l
   where l.bloc = 'equipe' and l.ligne = 'total';
$$;

-- ---------------------------------------------------------------------------
-- C36 : jour par jour
-- ---------------------------------------------------------------------------

-- CA de l'équipe de chaque jour d'une période. Un jour à venir n'a pas de CA (null, jamais 0),
-- sauf si une vente y est déjà datée : la somme des jours est toujours le CA de la période.
create function public.ca_par_jour(p_debut date, p_fin date, p_aujourdhui date)
returns table (jour date, etat text, ouvre boolean, ferie text, journee_speciale text, week_end boolean, ca_equipe numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  with ventes as (
    select v.date_ca, sum(v.montant_final) as somme
      from public.ca_attribue(p_debut, p_fin, p_aujourdhui) v
     where v.bloc = 'equipe'
     group by v.date_ca
  )
  select j.jour,
         case when j.jour < p_aujourdhui then 'termine' when j.jour = p_aujourdhui then 'en_cours' else 'a_venir' end,
         public.est_jour_ouvre(j.jour),
         (select f.libelle from public.jours_feries(extract(year from j.jour)::int) f where f.jour = j.jour),
         (select s.libelle from public.journees_speciales s where s.jour = j.jour),
         extract(isodow from j.jour) >= 6,
         case when j.jour <= p_aujourdhui then coalesce(ve.somme, 0) else ve.somme end::numeric(12, 2)
    from (select d::date as jour from generate_series(p_debut::timestamp, p_fin::timestamp, interval '1 day') d) j
    left join ventes ve on ve.date_ca = j.jour
   order by j.jour;
$$;

-- Courbe de la page Mois actuelle : mêmes colonnes, même définition, lue dans ca_par_jour.
create or replace function public.ca_mois_par_jour(p_jour date default null, p_aujourdhui date default null)
returns table (jour date, ouvre boolean, ferie text, week_end boolean, termine boolean, ca_equipe numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  m as (
    select date_trunc('month', coalesce(p_jour, p.auj)::timestamp)::date as debut, p.auj from p
  )
  select c.jour, c.ouvre, c.ferie, c.week_end, c.etat = 'termine', c.ca_equipe
    from m cross join lateral public.ca_par_jour(m.debut, (m.debut + interval '1 month')::date - 1, m.auj) c
   order by c.jour;
$$;

-- Semaine : il_faudrait = ce qu'il reste à faire par jour (C28), sur chaque jour ouvré après aujourd'hui.
create function public.ca_semaine_par_jour(p_jour date default null, p_aujourdhui date default null)
returns table (
  jour date, etat text, ouvre boolean, ferie text, journee_speciale text, week_end boolean, ca_equipe numeric(12, 2), il_faudrait numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  select c.*, case when c.ouvre and c.etat = 'a_venir' then a.manque_par_jour end
    from public.avancement_equipe('semaine', p_jour, p_aujourdhui) a
    cross join lateral public.ca_par_jour(a.debut, a.fin, a.aujourdhui) c
   order by c.jour;
$$;

-- Mois : chaque jour, avec
--   rang      = rang du jour ouvré dans le mois ;
--   rythme    = objectif d'équipe de la semaine ÷ jours ouvrés de cette semaine ;
--   decroche  = jour ouvré terminé, hors journée spéciale (C34), strictement sous
--               seuil_jour_decroche_pct du rythme ;
--   jour_n1, ca_n1 = jour ouvré de même rang du même mois de l'an dernier et son CA ; null tant
--               que ce mois n'est pas couvert (n1_disponible faux).
create function public.courbe_mois(p_jour date default null, p_aujourdhui date default null)
returns table (
  jour date, etat text, ouvre boolean, ferie text, journee_speciale text, week_end boolean, ca_equipe numeric(12, 2),
  rang integer, rythme numeric(12, 2), decroche boolean, n1_disponible boolean, jour_n1 date, ca_n1 numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  m as (
    select x.debut, (x.debut + interval '1 month')::date - 1 as fin, (x.debut - interval '1 year')::date as debut_n1,
           ((x.debut - interval '1 year') + interval '1 month')::date - 1 as fin_n1, x.auj
      from (select date_trunc('month', coalesce(p_jour, p.auj)::timestamp)::date as debut, p.auj from p) x
  ),
  jours as (
    select c.*, case when c.ouvre then (count(*) filter (where c.ouvre) over (order by c.jour))::int end as rang,
           date_trunc('week', c.jour::timestamp)::date as lundi
      from m cross join lateral public.ca_par_jour(m.debut, m.fin, m.auj) c
  ),
  semaines as (
    select s.lundi, public.reglage('objectif_equipe_hebdo') / nullif((select count(*) from public.jours_ouvres(s.lundi, s.lundi + 6)), 0) as rythme
      from (select distinct j.lundi from jours j) s
  ),
  n1 as (
    select o.rang, o.jour, c.ca_equipe
      from m
      cross join lateral public.jours_ouvres(m.debut_n1, m.fin_n1) o
      join lateral public.ca_par_jour(m.debut_n1, m.fin_n1, m.auj) c on c.jour = o.jour
     where public.periode_couverte(m.debut_n1)
  )
  select j.jour, j.etat, j.ouvre, j.ferie, j.journee_speciale, j.week_end, j.ca_equipe, j.rang,
         case when j.ouvre then (floor(s.rythme * 100 + 0.5) / 100)::numeric(12, 2) end,
         j.ouvre and j.etat = 'termine' and j.journee_speciale is null
           and coalesce(j.ca_equipe * 100 < s.rythme * public.reglage('seuil_jour_decroche_pct'), false),
         public.periode_couverte(m.debut_n1), n1.jour, n1.ca_equipe
    from jours j
    cross join m
    join semaines s on s.lundi = j.lundi
    left join n1 on n1.rang = j.rang
   order by j.jour;
$$;

-- ---------------------------------------------------------------------------
-- C37 : avancement et statut, par personne
-- ---------------------------------------------------------------------------

--   atteint          CA >= objectif ;
--   non_atteint      période finie, objectif manqué ;
--   dans_le_rythme   part atteinte >= repère (jours ouvrés écoulés, aujourd'hui compris, C28) ;
--   un_peu_en_retard part atteinte >= seuil_statut_retard_pct du repère ;
--   decroche         en dessous.
-- Null (aucun jugement) : pas d'objectif, ou aucun jour ouvré terminé sans objectif atteint.
create function public.statut_objectif(p_ca numeric, p_objectif numeric, p_ecoules integer, p_termines integer, p_total integer, p_finie boolean)
returns text
  language sql stable security invoker set search_path = ''
as $$
  select case when p_objectif is null or p_objectif <= 0 then null
              when p_ca >= p_objectif then 'atteint'
              when p_finie then 'non_atteint'
              when p_termines = 0 or p_ecoules = 0 then null
              when p_ca * p_total >= p_objectif * p_ecoules then 'dans_le_rythme'
              when p_ca * p_total * 100 >= p_objectif * p_ecoules * public.reglage('seuil_statut_retard_pct') then 'un_peu_en_retard'
              else 'decroche' end;
$$;

-- Une ligne par personne, puis les totaux et les blocs à part (mêmes lignes et même CA que les
-- pages actuelles). Objectifs : équipe seulement ; l'équipe lit avancement_equipe.
--   jours_absence  jours ouvrés écoulés, aujourd'hui compris, couverts par une absence ;
--   conge_jusquau, retour : absence en cours aujourd'hui, si aujourd'hui est dans la période.
-- Une personne absente tous les jours ouvrés écoulés n'a pas de statut.
create function public.avancement_par_personne(p_periode text, p_jour date default null, p_aujourdhui date default null)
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
    select x.commercial_record_id, count(*)::int as nb
      from a
      cross join lateral public.jours_absence(a.debut, least(a.fin, a.aujourdhui)) x
     where public.est_jour_ouvre(x.jour)
     group by x.commercial_record_id
  ),
  lignes as (
    select v.*, o.rang, coalesce(ab.nb, 0) as absents,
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
         a.repere_pct,
         case when l.ligne = 'commercial' and j.ecoules > 0 and l.absents >= j.ecoules then null
              else public.statut_objectif(l.ca, l.but, j.ecoules, j.termines, j.total, j.finie) end,
         l.fin_prevue, (l.fin_prevue - l.but)::numeric(12, 2),
         case when l.ligne = 'commercial' then l.absents end, c.au, case when c.au is not null then public.jour_ouvre_suivant(c.au) end, l.rang
    from lignes l
    cross join a
    cross join j
    left join public.absences c on c.commercial_record_id = l.commercial_record_id and a.aujourdhui between c.du and c.au and a.aujourdhui between a.debut and a.fin
   order by l.ordre, l.rang;
$$;

-- ---------------------------------------------------------------------------
-- C38 : rythme d'appels de la semaine, moyenne de l'équipe et « à surveiller »
-- ---------------------------------------------------------------------------

-- moyennes_activite_semaine : même définition (lot 9.1a), plus l'heure moyenne du premier appel
-- en secondes, pour comparer sans perdre les secondes.
drop function public.moyennes_activite_semaine(date, date);

create function public.moyennes_activite_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, jours_ouvres_termines integer, bloc text, commercial_record_id text, nom text,
  appels_jours_ouvres integer, duree_jours_ouvres_secondes integer, appels_par_jour numeric(8, 1),
  duree_par_jour_secondes integer, heure_moyenne_premier_appel text, jours_avec_appel integer,
  appels_hors_jours_ouvres integer, duree_hors_jours_ouvres_secondes integer, ordre integer,
  jours_retenus integer, jours_absence integer, premier_appel_moyen_secondes integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.auj)::timestamp)::date as lundi, p.auj from p
  ),
  ouvres_termines as (
    select o.jour from s cross join lateral public.jours_ouvres_activite(s.lundi, s.lundi + 6) o where o.jour < s.auj
  ),
  n as (
    select count(*)::int as n from ouvres_termines
  ),
  absents as (
    select ab.commercial_record_id, ab.jour from s cross join lateral public.jours_absence(s.lundi, s.lundi + 6) ab
  ),
  absences_retenues as (
    select x.commercial_record_id, count(*)::int as nb from absents x join ouvres_termines o on o.jour = x.jour group by x.commercial_record_id
  ),
  appels as (
    select a.commercial_record_id, a.debut, a.duree_conversation, public.jour_paris(a.debut) as jour
      from s
      cross join lateral public.appels_sortants(s.lundi::timestamp at time zone 'Europe/Paris',
                                                (s.lundi + 7)::timestamp at time zone 'Europe/Paris') a
     where a.doublon_de is null and a.commercial_record_id is not null
  ),
  classes as (
    select a.*, exists (select 1 from public.jours_ouvres_activite(a.jour, a.jour)) as ouvre, a.jour < s.auj as termine,
           exists (select 1 from absents x where x.commercial_record_id = a.commercial_record_id and x.jour = a.jour) as absent
      from appels a cross join s
  ),
  agg as (
    select c.commercial_record_id,
           (count(*) filter (where c.ouvre and c.termine and not c.absent))::int as nb_jo,
           coalesce(sum(c.duree_conversation) filter (where c.ouvre and c.termine and not c.absent), 0) as duree_jo,
           (count(*) filter (where not c.ouvre))::int as nb_hjo,
           coalesce(sum(c.duree_conversation) filter (where not c.ouvre), 0) as duree_hjo
      from classes c group by c.commercial_record_id
  ),
  premiers as (
    select c.commercial_record_id, c.jour, min(c.debut) as premier
      from classes c where c.ouvre and c.termine and not c.absent group by c.commercial_record_id, c.jour
  ),
  pm as (
    select x.commercial_record_id, count(*)::int as jours,
           floor(avg(extract(epoch from (x.premier at time zone 'Europe/Paris')::time)) + 0.5) as secondes
      from premiers x group by x.commercial_record_id
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20)
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_activite(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_activite(c.perimetre) in ('equipe', 'freelances')
  ),
  retenus as (
    select pe.record_id, n.n - coalesce(ar.nb, 0) as jr, coalesce(ar.nb, 0) as ja
      from personnes pe cross join n left join absences_retenues ar on ar.commercial_record_id = pe.record_id
  )
  select s.lundi, s.lundi + 6, n.n, pe.bloc, pe.record_id, pe.hubspot_name,
         coalesce(ag.nb_jo, 0), floor(coalesce(ag.duree_jo, 0) + 0.5)::int,
         case when r.jr > 0 then (floor(coalesce(ag.nb_jo, 0) * 10.0 / r.jr + 0.5) / 10)::numeric(8, 1) end,
         case when r.jr > 0 then floor(coalesce(ag.duree_jo, 0) / r.jr + 0.5)::int end,
         to_char(make_interval(secs => pm.secondes::double precision), 'HH24:MI'),
         coalesce(pm.jours, 0),
         coalesce(ag.nb_hjo, 0), floor(coalesce(ag.duree_hjo, 0) + 0.5)::int,
         bl.ordre, r.jr, r.ja, pm.secondes::int
    from personnes pe
    join blocs bl on bl.bloc = pe.bloc
    join retenus r on r.record_id = pe.record_id
    cross join s
    cross join n
    left join agg ag on ag.commercial_record_id = pe.record_id
    left join pm on pm.commercial_record_id = pe.record_id
   order by bl.ordre, pe.hubspot_name;
$$;

-- Moyenne de l'équipe = moyenne simple des personnes ayant au moins un jour retenu (hors
-- absences et journées spéciales, C27 et C34) ; pour l'heure, celles qui ont appelé.
-- À surveiller = au moins seuil_ecart_net_pct moins bien que cette moyenne : moins d'appels,
-- moins de temps, ou un premier appel plus tardif, compté depuis « Début de journée ».
-- Freelances : leurs chiffres, sans comparaison. Null = rien à comparer.
create function public.rythme_appels_semaine(p_jour date default null, p_aujourdhui date default null)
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
    select public.reglage('seuil_ecart_net_pct') as seuil, floor(public.reglage('heure_debut_journee') / 100) * 3600 + (public.reglage('heure_debut_journee')::int % 100) * 60 as depart
  )
  select m.lundi, m.dimanche, m.jours_ouvres_termines, m.bloc, 'commercial', m.commercial_record_id, m.nom, m.jours_retenus, m.jours_absence,
         m.appels_par_jour, m.duree_par_jour_secondes, m.heure_moyenne_premier_appel,
         case when m.bloc = 'equipe' and e.appels > 0 then m.appels * 100 <= e.appels * (100 - r.seuil) end,
         case when m.bloc = 'equipe' and e.duree > 0 then m.duree * 100 <= e.duree * (100 - r.seuil) end,
         case when m.bloc = 'equipe' and e.premier > r.depart then (m.premier_appel_moyen_secondes - r.depart) * 100 >= (e.premier - r.depart) * (100 + r.seuil) end,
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
-- C39 : chiffres clés de l'Historique, et disponibilité de l'an dernier
-- ---------------------------------------------------------------------------

-- Lit les 52 semaines de historique_hebdo ; une semaine aux ventes incomplètes n'entre nulle part.
--   derniere_*   dernière semaine terminée, son objectif (équipe) et la même semaine N-1 ;
--   meilleure_*  plus fort CA d'une semaine terminée ; à égalité, la plus récente ;
--   total        somme des semaines disponibles, semaine en cours comprise, depuis `depuis` ;
--                periode_complete : les 52 semaines sont disponibles ;
--   ecart_pct    CA des semaines terminées qui ont leur semaine N-1, face à ces mêmes semaines
--                N-1 : jamais une période face à une autre plus courte. Null si la référence
--                est à 0 ou s'il n'y a aucune semaine comparable.
create function public.historique_statistiques(p_aujourdhui date default null)
returns table (
  bloc text, ligne text, commercial_record_id text, nom text,
  derniere_lundi date, derniere_ca numeric(12, 2), derniere_objectif numeric(12, 2), derniere_ca_n1 numeric(12, 2), derniere_ecart_pct numeric(12, 1),
  meilleure_lundi date, meilleure_ca numeric(12, 2), total numeric(12, 2), depuis date, nb_semaines integer, periode_complete boolean,
  nb_semaines_comparees integer, ca_compare numeric(12, 2), ca_compare_n1 numeric(12, 2), ecart_pct numeric(12, 1), rang integer
)
  language sql stable security invoker set search_path = ''
as $$
  with h as materialized (
    select x.*, x.disponible and not x.en_cours as terminee, x.disponible and not x.en_cours and x.n1_disponible as comparable
      from public.historique_hebdo(p_aujourdhui) x
  ),
  s as (
    select h.bloc, h.ligne, h.commercial_record_id, h.nom, h.ordre,
           max(h.lundi) filter (where h.terminee) as derniere,
           (array_agg(h.lundi order by h.ca desc, h.lundi desc) filter (where h.terminee))[1] as meilleure,
           sum(h.ca) as total, min(h.lundi) filter (where h.disponible) as depuis,
           (count(*) filter (where h.disponible))::int as nb, bool_and(h.disponible) as complete,
           (count(*) filter (where h.comparable))::int as nb_n1,
           sum(h.ca) filter (where h.comparable) as compare, sum(h.ca_n1) filter (where h.comparable) as compare_n1
      from h group by h.bloc, h.ligne, h.commercial_record_id, h.nom, h.ordre
  )
  select s.bloc, s.ligne, s.commercial_record_id, s.nom,
         s.derniere, d.ca, case when s.bloc = 'equipe' and s.ligne = 'total' and s.derniere is not null then public.reglage('objectif_equipe_hebdo')::numeric(12, 2) end,
         d.ca_n1, case when d.ca_n1 > 0 then (floor((d.ca - d.ca_n1) * 1000 / d.ca_n1 + 0.5) / 10)::numeric(12, 1) end,
         s.meilleure, b.ca, s.total::numeric(12, 2), s.depuis, s.nb, s.complete,
         s.nb_n1, s.compare::numeric(12, 2), s.compare_n1::numeric(12, 2),
         case when s.compare_n1 > 0 then (floor((s.compare - s.compare_n1) * 1000 / s.compare_n1 + 0.5) / 10)::numeric(12, 1) end,
         o.rang
    from s
    left join h d on d.lundi = s.derniere and d.bloc = s.bloc and d.ligne = s.ligne and d.commercial_record_id is not distinct from s.commercial_record_id
    left join h b on b.lundi = s.meilleure and b.bloc = s.bloc and b.ligne = s.ligne and b.commercial_record_id is not distinct from s.commercial_record_id
    left join public.ordre_personnes() o on o.commercial_record_id = s.commercial_record_id
   order by s.ordre, o.rang;
$$;

-- Première semaine et premier mois dont la période de l'an dernier est entièrement couverte
-- (D1, C14, C15). Tirés du réglage et des données, jamais écrits en dur.
create function public.disponibilite_n1()
returns table (couverture date, semaines_a_partir_du date, mois_a_partir_du date)
  language sql stable security invoker set search_path = ''
as $$
  select c.couverture,
         (select min(g::date) from generate_series(date_trunc('week', c.couverture::timestamp), c.couverture::timestamp + interval '60 weeks', interval '1 week') g
           where public.lundi_semaine_n1(g::date) >= c.couverture),
         (date_trunc('month', c.couverture::timestamp - interval '1 day') + interval '1 month' + interval '1 year')::date
    from (select public.couverture_ca() as couverture) c;
$$;

-- ---------------------------------------------------------------------------
-- C40 : constats de Semaine, Mois et Historique. La première condition vraie gagne.
-- ---------------------------------------------------------------------------

--   donnees_en_retard        ventes en retard, et pas de mise à jour depuis la fin de la période ;
--   objectif_atteint ; objectif_manque (période finie) ;
--   sans_projection          aucun jour ouvré terminé ;
--   sans_objectif            objectifs du mois pas tous saisis : CA et projection, sans jugement ;
--   projection_suffisante ; projection_insuffisante.
-- Phrases : src/lib/constats/phrases-periodes.ts, sans calcul.
create function public.constat_periode(p_periode text, p_maintenant timestamptz default now(), p_jour date default null)
returns table (code text, valeurs jsonb)
  language sql stable security invoker set search_path = ''
as $$
  with a as materialized (
    select x.* from public.avancement_equipe(p_periode, coalesce(p_jour, public.jour_paris(p_maintenant)), public.jour_paris(p_maintenant)) x
  ),
  f as (
    select x.* from public.fraicheur_ecran(p_maintenant) x where x.donnee = 'ventes'
  )
  select case when f.en_retard and (f.derniere_mise_a_jour is null or f.derniere_mise_a_jour < ((a.fin + 1)::timestamp at time zone 'Europe/Paris')) then 'donnees_en_retard'
              when a.objectif > 0 and a.ca_equipe >= a.objectif then 'objectif_atteint'
              when a.objectif > 0 and a.fin < a.aujourdhui then 'objectif_manque'
              when a.projection is null then 'sans_projection'
              when a.objectif is null or a.objectif <= 0 then 'sans_objectif'
              when a.avance >= 0 then 'projection_suffisante'
              else 'projection_insuffisante' end,
         jsonb_build_object('avancement', to_jsonb(a), 'ventes_le', f.derniere_mise_a_jour, 'prochaine_mise_a_jour', f.prochaine_mise_a_jour,
                            'nb_objectifs_saisis', o.nb_saisis, 'nb_personnes', o.nb_personnes)
    from a cross join f cross join lateral public.objectif_equipe_mois(a.debut) o;
$$;

create function public.constat_historique(p_maintenant timestamptz default now())
returns table (code text, valeurs jsonb)
  language sql stable security invoker set search_path = ''
as $$
  select case when s.derniere_lundi is null then 'sans_donnee'
              when f.en_retard and (f.derniere_mise_a_jour is null or f.derniere_mise_a_jour < ((s.derniere_lundi + 7)::timestamp at time zone 'Europe/Paris')) then 'donnees_en_retard'
              when s.derniere_ca >= s.derniere_objectif then 'objectif_atteint'
              else 'objectif_manque' end,
         jsonb_build_object('lundi', s.derniere_lundi, 'dimanche', s.derniere_lundi + 6, 'ca', s.derniere_ca, 'objectif', s.derniere_objectif,
                            'manque', greatest(s.derniere_objectif - s.derniere_ca, 0), 'ventes_le', f.derniere_mise_a_jour,
                            'prochaine_mise_a_jour', f.prochaine_mise_a_jour)
    from public.historique_statistiques(public.jour_paris(p_maintenant)) s
    cross join (select x.* from public.fraicheur_ecran(p_maintenant) x where x.donnee = 'ventes') f
   where s.bloc = 'equipe' and s.ligne = 'total';
$$;

-- ---------------------------------------------------------------------------
-- C42 : alerte de mi-mois, au brief du matin
-- ---------------------------------------------------------------------------

alter table public.alertes drop constraint alertes_regle_check;
alter table public.alertes add constraint alertes_regle_check check (
  regle in ('brief_matin', 'equipe_mercredi', 'baisse_n1', 'devis_non_signe', 'jours_sans_vente', 'premier_appel_tardif', 'activite_en_baisse', 'objectif_mi_mois')
);

-- evaluer_alertes : même définition (lot 9.1a), plus le bloc 2f.
create or replace function public.evaluer_alertes(p_execution bigint, p_maintenant timestamptz default now())
returns table (bloquee boolean, nb_creees integer, motifs text[])
  language plpgsql security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_jour      date := public.jour_paris(p_maintenant);
  v_lundi     date := date_trunc('week', public.jour_paris(p_maintenant)::timestamp)::date;
  v_hhmm      integer := public.heure_paris_hhmm(p_maintenant);
  v_motifs    text[] := '{}';
  v_creees    integer := 0;
  v_n         integer;
  v_derniere  timestamptz;
  v_retard    boolean;
  v_ca        numeric;
  v_objectif  numeric;
  v_seuil     numeric;
  v_montant   numeric;
  v_brief     bigint;
  v_cmp       record;
  v_nb_jours  integer;
  v_valeurs   jsonb;
  v_envoyable text;
  v_precedent timestamptz;
  v_seuil_devis numeric;
  v_dernier_ouvre date;
  v_retard_appels text;
  v_speciale  text;
  v_activite  jsonb;
  v_mi_mois   date;
  v_ouvres    integer;
begin
  perform 1 from public.alertes_executions e where e.id = p_execution and e.statut = 'en_cours';
  if not found then
    raise exception 'evaluer_alertes : exécution % introuvable ou déjà terminée', p_execution;
  end if;
  -- C19 : ce qui est évalué sans Slack configuré ne partira jamais ; ce qui attend depuis
  -- plus que le délai d'expiration ne partira plus.
  select case when e.slack_configure then 'a_envoyer' else 'non_configure' end into v_envoyable
    from public.alertes_executions e where e.id = p_execution;
  perform public.expirer_alertes(p_maintenant);

  -- 0. Fail-closed sur la fraîcheur des données Airtable.
  select ec.derniere_reussite, ec.en_retard into v_derniere, v_retard
    from public.etat_collectes(p_maintenant) ec where ec.source = 'airtable';
  if v_derniere is null or v_retard then
    v_motifs := array[format(
      'bloquée : collecte Airtable en retard (dernière réussite : %s ; seuil : %s h) : aucune alerte ni brief évalué',
      coalesce(to_char(v_derniere at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), 'aucune'),
      public.reglage('retard_collecte_heures')::text)];
    update public.alertes_executions set bloquee = true, motifs = v_motifs, nb_creees = 0 where id = p_execution;
    return query select true, 0, v_motifs;
    return;
  end if;

  -- 1. Équipe sous le seuil le mercredi soir.
  if extract(isodow from v_jour) = 3 and v_hhmm >= public.reglage('heure_alerte_mercredi') then
    select s.ca_equipe, s.objectif into v_ca, v_objectif from public.synthese_semaine(v_jour, v_jour) s;
    v_seuil := public.reglage('seuil_alerte_mercredi_pct');
    v_montant := floor(v_objectif * v_seuil + 0.5) / 100;
    insert into public.alertes (regle, cle, periode_debut, periode_fin, declenchee, valeurs, evaluee_le, execution_id, statut_envoi)
    values ('equipe_mercredi', v_lundi::text, v_lundi, v_lundi + 6, v_ca < v_montant,
            jsonb_build_object('jour', v_jour, 'heure', to_char(p_maintenant at time zone 'Europe/Paris', 'HH24:MI'),
                               'ca_equipe', v_ca, 'objectif', v_objectif, 'seuil_pct', v_seuil, 'seuil_montant', v_montant),
            p_maintenant, p_execution, case when v_ca < v_montant then v_envoyable else 'sans_objet' end)
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;
  end if;

  -- 2. Brief du matin et règles du matin.
  -- C20 : fenêtre [heure_brief_matin ; heure_fin_brief_matin[ (début inclus, fin exclue).
  if public.est_jour_ouvre(v_jour)
     and v_hhmm >= public.reglage('heure_brief_matin') and v_hhmm < public.reglage('heure_fin_brief_matin')
     and not exists (select 1 from public.alertes a where a.regle = 'brief_matin' and a.cle = v_jour::text) then
    v_brief := nextval(pg_get_serial_sequence('public.alertes', 'id'));
    -- Instant du brief précédent (C19) ; aucun : première évaluation, le stock est l'état initial.
    select max(a.evaluee_le) into v_precedent from public.alertes a where a.regle = 'brief_matin';
    -- C21 : dernier jour ouvré strictement avant aujourd'hui (CA du brief et alertes d'appels).
    select max(o.jour) into v_dernier_ouvre from public.jours_ouvres(v_jour - 31, v_jour - 1) o;

    -- 2a. Baisse face à la même semaine N-1.
    select * into v_cmp from public.comparaison_ca('semaine_n1', v_jour, v_jour) c where c.bloc = 'equipe' and c.ligne = 'total';
    v_seuil := public.reglage('seuil_baisse_n1_pct');
    if not v_cmp.disponible then
      v_motifs := v_motifs || format('baisse N-1 : N-1 non disponible (%s), aucune alerte', v_cmp.motif);
    elsif v_cmp.ca_reference <= 0 then
      v_motifs := v_motifs || format('baisse N-1 : référence N-1 à %s €, pas de comparaison', v_cmp.ca_reference);
    elsif v_cmp.ca * 100 <= v_cmp.ca_reference * (100 - v_seuil) then
      insert into public.alertes (regle, cle, periode_debut, periode_fin, declenchee, valeurs, evaluee_le, execution_id, brief_id, statut_envoi)
      values ('baisse_n1', v_lundi::text, v_lundi, v_lundi + 6, true,
              jsonb_build_object('jour', v_jour, 'k', v_cmp.k, 'k_reference', v_cmp.k_reference, 'ref_debut', v_cmp.ref_debut,
                                 'ca', v_cmp.ca, 'ca_reference', v_cmp.ca_reference, 'ecart', v_cmp.ecart,
                                 'ecart_pct', v_cmp.ecart_pct, 'seuil_pct', v_seuil),
              p_maintenant, p_execution, v_brief, 'dans_le_brief')
      on conflict (regle, cle) do nothing;
      get diagnostics v_n = row_count;
      v_creees := v_creees + v_n;
    end if;

    -- 2f. Objectif de mi-mois (C42), par commercial de l'équipe : une seule fois par mois, au
    -- premier brief produit une fois la moitié des jours ouvrés du mois terminée. Sans objectif
    -- saisi, rien n'est évalué pour la personne.
    select min(o.jour) filter (where o.rang * 2 >= x.n), max(x.n) into v_mi_mois, v_ouvres
      from public.jours_ouvres(date_trunc('month', v_jour::timestamp)::date, (date_trunc('month', v_jour::timestamp) + interval '1 month')::date - 1) o
      cross join (select count(*)::int as n from public.jours_ouvres(date_trunc('month', v_jour::timestamp)::date,
                                                                     (date_trunc('month', v_jour::timestamp) + interval '1 month')::date - 1)) x;
    if v_jour > v_mi_mois
       and not exists (select 1 from public.alertes a where a.regle = 'brief_matin' and a.periode_debut > v_mi_mois and a.periode_debut < v_jour) then
      v_seuil := public.reglage('seuil_mi_mois_pct');
      insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                  execution_id, brief_id, statut_envoi)
      select 'objectif_mi_mois', p.commercial_record_id || ':' || p.debut, p.debut, p.fin, p.commercial_record_id, p.ca < x.montant,
             jsonb_build_object('mois', p.debut, 'jour', v_jour, 'nom', p.nom, 'ca', p.ca, 'objectif', p.objectif, 'atteint_pct', p.atteint_pct,
                                'seuil_pct', v_seuil, 'seuil_montant', x.montant, 'jours_absence', p.jours_absence, 'jours_ouvres', v_ouvres,
                                'jours_ouvres_termines', (select count(*) from public.jours_ouvres(p.debut, v_jour - 1))),
             p_maintenant, p_execution, case when p.ca < x.montant then v_brief end,
             case when p.ca < x.montant then 'dans_le_brief' else 'sans_objet' end
        from public.avancement_par_personne('mois', v_jour, v_jour) p
        cross join lateral (select (floor(p.objectif * v_seuil + 0.5) / 100)::numeric(12, 2) as montant) x
       where p.bloc = 'equipe' and p.ligne = 'commercial' and p.objectif is not null
       order by p.rang
      on conflict (regle, cle) do nothing;
      get diagnostics v_n = row_count;
      v_creees := v_creees + v_n;
      select o.nb_personnes - o.nb_saisis into v_n from public.objectif_equipe_mois(v_jour) o;
      if v_n > 0 then
        v_motifs := v_motifs || format('objectif de mi-mois : %s %s, aucune alerte pour ces personnes', v_n,
                                       case when v_n > 1 then 'objectifs non saisis' else 'objectif non saisi' end);
      end if;
    end if;

    -- 2b. Devis non signés depuis plus de seuil_devis_jours (une ligne par devis, une seule fois).
    -- C19 : un devis qui n'avait pas encore franchi le seuil au brief précédent entre dans
    -- le bloc groupé du brief (« dans_le_brief ») ; un devis qui l'avait déjà franchi, ou
    -- tout le stock lors de la première évaluation, est inscrit « etat_initial », jamais envoyé.
    v_seuil_devis := public.reglage('seuil_devis_jours');
    insert into public.alertes (regle, cle, periode_debut, commercial_record_id, devis_record_id, declenchee, valeurs, evaluee_le,
                                execution_id, brief_id, statut_envoi)
    select 'devis_non_signe', d.record_id, public.jour_paris(d.cree_le), d.commercial_record_id, d.record_id, true,
           jsonb_build_object('montant', d.montant_final, 'cree_le', public.iso_utc(d.cree_le),
                              'anciennete_jours', public.anciennete_jours(d.cree_le, p_maintenant),
                              'seuil_jours', v_seuil_devis, 'nom', d.nom),
           p_maintenant, p_execution,
           case when f.franchi then v_brief end,
           case when f.franchi then 'dans_le_brief' else 'etat_initial' end
      from public.devis_envoyes(p_maintenant) d
      cross join lateral (
        select v_precedent is not null and not (v_precedent - d.cree_le > make_interval(days => v_seuil_devis::int)) as franchi
      ) f
     where not d.archive and d.bloc = 'equipe'
       and p_maintenant - d.cree_le > make_interval(days => v_seuil_devis::int)
     order by d.cree_le, d.record_id
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;

    -- 2c. Jours ouvrés consécutifs sans vente (C13), par commercial de l'équipe ; les jours
    -- d'absence du commercial ne comptent pas (C27).
    v_nb_jours := public.reglage('jours_sans_vente')::int;
    insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                execution_id, brief_id, statut_envoi)
    with derniers as (
      select o.jour from public.jours_ouvres_activite(v_jour - 400, v_jour - 1) o order by o.jour desc limit v_nb_jours
    ),
    absents as (
      select x.commercial_record_id, x.jour from public.jours_absence(v_jour - 400, v_jour - 1) x
    ),
    series as (
      -- Lot 6 : même fonction que la vue détaillée (jours_sans_vente), équipe seulement ;
      -- lot 8 bis : sans les jours d'absence.
      select j.commercial_record_id as record_id, j.nom, j.derniere_vente as derniere, j.debut_serie as debut
        from public.jours_sans_vente(v_jour, true) j
       where j.bloc = 'equipe'
         and (select count(*) from derniers) = v_nb_jours
         and j.nb_jours >= v_nb_jours
    )
    select 'jours_sans_vente', s.record_id || ':' || s.debut, s.debut, v_jour - 1, s.record_id, true,
           jsonb_build_object('jours', (select jsonb_agg(x.jour order by x.jour)
                                          from (select o.jour from public.jours_ouvres_activite(v_jour - 400, v_jour - 1) o
                                                 where not exists (select 1 from absents a
                                                                    where a.commercial_record_id = s.record_id and a.jour = o.jour)
                                                 order by o.jour desc limit v_nb_jours) x),
                              'derniere_vente', s.derniere, 'nb_jours', v_nb_jours, 'nom', s.nom),
           p_maintenant, p_execution, v_brief, 'dans_le_brief'
      from series s
     order by s.nom
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;

    -- 2e. Alertes d'appels du dernier jour ouvré (C18 amendée, C27).
    select string_agg(format('collecte %s en retard (dernière réussite : %s ; seuil : %s h)',
                             case ec.source when 'aircall' then 'Aircall' else 'Flunter' end,
                             coalesce(to_char(ec.derniere_reussite at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), 'aucune'),
                             public.reglage('retard_collecte_heures')::text), ', ' order by ec.source)
      into v_retard_appels
      from public.etat_collectes(p_maintenant) ec
     where ec.source in ('aircall', 'flunter') and (ec.derniere_reussite is null or ec.en_retard);
    select format('journée spéciale (%s)', s.libelle) into v_speciale from public.journees_speciales s where s.jour = v_dernier_ouvre;
    v_retard_appels := coalesce(v_speciale, v_retard_appels);

    if v_dernier_ouvre is null then
      v_motifs := v_motifs || 'alertes d’appels non évaluées : aucun jour ouvré dans les 31 jours précédents'::text;
      v_activite := jsonb_build_object('evaluee', false, 'jour', null, 'motif', 'aucun jour ouvré dans les 31 jours précédents',
                                       'sans_appel', '[]'::jsonb, 'en_conge', '[]'::jsonb);
    elsif v_retard_appels is not null then
      -- Fail-closed : aucune alerte d'appels sur des données en retard ; le congé, lui, ne
      -- dépend que des absences.
      v_motifs := v_motifs || format('alertes d’appels non évaluées : %s', v_retard_appels);
      v_activite := jsonb_build_object(
        'evaluee', false, 'jour', v_dernier_ouvre, 'motif', v_retard_appels, 'sans_appel', '[]'::jsonb,
        'en_conge', coalesce((select jsonb_agg(jsonb_build_object('commercial_record_id', a.commercial_record_id, 'nom', a.nom,
                                                                 'du', a.absence_du, 'au', a.absence_au, 'retour', a.retour) order by a.ordre)
                                from public.alertes_activite(v_dernier_ouvre) a where a.etat = 'absent'), '[]'::jsonb));
    else
      insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                  execution_id, brief_id, statut_envoi)
      with a as materialized (
        select * from public.alertes_activite(v_dernier_ouvre)
      ),
      lignes as (
        select 1 as rang, a.ordre, 'premier_appel_tardif'::text as regle, a.commercial_record_id, coalesce(a.premier_appel_tardif, false) as declenchee,
               jsonb_build_object('jour', a.jour, 'etat', a.etat, 'nom', a.nom, 'nb_appels', a.nb_appels,
                                  'heure_premier_appel', a.heure_premier_appel, 'heure_limite', a.heure_limite,
                                  'retour', a.retour, 'motif', case when a.etat <> 'present' then a.motif_activite end) as valeurs
          from a
        union all
        select 2, a.ordre, 'activite_en_baisse', a.commercial_record_id, coalesce(a.activite_en_baisse, false),
               jsonb_build_object('jour', a.jour, 'etat', a.etat, 'nom', a.nom, 'nb_appels', a.nb_appels,
                                  'evaluee', a.activite_evaluee, 'moyenne_appels', a.moyenne_appels, 'jours_retenus', a.jours_retenus,
                                  'total_appels_retenus', a.total_appels_retenus, 'seuil_pct', a.seuil_pct, 'jours_min', a.jours_min,
                                  'fenetre_debut', a.jour - 28, 'fenetre_fin', a.jour - 1, 'retour', a.retour, 'motif', a.motif_activite)
          from a
      )
      select l.regle, l.commercial_record_id || ':' || v_dernier_ouvre, v_dernier_ouvre, v_dernier_ouvre, l.commercial_record_id,
             l.declenchee, l.valeurs, p_maintenant, p_execution,
             case when l.declenchee then v_brief end,
             case when l.declenchee then 'dans_le_brief' else 'sans_objet' end
        from lignes l
       order by l.rang, l.ordre
      on conflict (regle, cle) do nothing;
      get diagnostics v_n = row_count;
      v_creees := v_creees + v_n;

      -- Sans appel et en congé : lus dans les lignes de la règle B qui viennent d'être
      -- inscrites (une par commercial du bloc Équipe), sans second calcul.
      select jsonb_build_object(
               'evaluee', true, 'jour', v_dernier_ouvre, 'motif', null,
               'sans_appel', coalesce(jsonb_agg(jsonb_build_object('commercial_record_id', x.commercial_record_id, 'nom', x.valeurs ->> 'nom')
                                                order by x.id) filter (where x.valeurs ->> 'etat' = 'sans_appel'), '[]'::jsonb),
               'en_conge', coalesce(jsonb_agg(jsonb_build_object('commercial_record_id', x.commercial_record_id, 'nom', x.valeurs ->> 'nom',
                                                                 'retour', x.valeurs ->> 'retour')
                                              order by x.id) filter (where x.valeurs ->> 'etat' = 'absent'), '[]'::jsonb))
        into v_activite
        from public.alertes x
       where x.regle = 'premier_appel_tardif' and x.periode_debut = v_dernier_ouvre;
    end if;

    -- 2d. Le brief, composé des fonctions existantes.
    -- C21 : CA du dernier jour ouvré strictement avant aujourd'hui (même calendrier
    -- jours_ouvres, même fonction ca_jour). Le CA du week-end et des fériés n'y figure pas ;
    -- il reste compté dans sa semaine. Aucun jour ouvré dans les 31 jours : non disponible.
    select jsonb_build_object(
             'jour', v_jour,
             'dernier_jour_ouvre', v_dernier_ouvre,
             'ca_dernier_jour_ouvre', (select cj.ca from public.ca_jour(v_dernier_ouvre, v_jour) cj
                                        where v_dernier_ouvre is not null and cj.bloc = 'equipe' and cj.ligne = 'total'),
             'semaine', (select jsonb_build_object('lundi', s.lundi, 'ca_equipe', s.ca_equipe, 'objectif', s.objectif,
                                                   'reste_a_faire', s.reste_a_faire, 'projection', s.projection,
                                                   'projection_disponible_le', s.projection_disponible_le)
                           from public.synthese_semaine(v_jour, v_jour) s),
             'comparaison_semaine_precedente',
               (select jsonb_build_object('disponible', c.disponible, 'motif', c.motif, 'k', c.k, 'k_reference', c.k_reference,
                                          'ca', c.ca, 'ca_reference', c.ca_reference, 'ecart', c.ecart, 'ecart_pct', c.ecart_pct)
                  from public.comparaison_ca('semaine_precedente', v_jour, v_jour) c
                 where c.bloc = 'equipe' and c.ligne = 'total'),
             'devis_en_attente',
               (select jsonb_build_object('nb_devis', d.nb_devis, 'montant', d.montant, 'anciennete_max_jours', d.anciennete_max_jours)
                  from public.devis_en_attente(p_maintenant) d where d.bloc = 'equipe' and d.ligne = 'total'),
             -- C19 : un seul bloc pour les devis qui ont franchi le seuil depuis le brief précédent.
             'devis_franchis',
               (select jsonb_build_object('nb', count(*), 'montant', coalesce(sum((a.valeurs ->> 'montant')::numeric), 0),
                                          'seuil_jours', v_seuil_devis)
                  from public.alertes a where a.regle = 'devis_non_signe' and a.brief_id = v_brief),
             'activite', v_activite,
             'alertes',
               coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'regle', a.regle, 'commercial_record_id', a.commercial_record_id,
                                                             'devis_record_id', a.devis_record_id, 'valeurs', a.valeurs) order by a.id)
                           from public.alertes a
                          where a.declenchee and a.regle not in ('brief_matin', 'devis_non_signe')
                            and a.brief_id = v_brief), '[]'::jsonb)
           ) into v_valeurs;

    insert into public.alertes (id, regle, cle, periode_debut, periode_fin, declenchee, valeurs, evaluee_le, execution_id, statut_envoi)
    values (v_brief, 'brief_matin', v_jour::text, v_jour, v_jour, true, v_valeurs, p_maintenant, p_execution, v_envoyable);
    v_creees := v_creees + 1;
  elsif public.est_jour_ouvre(v_jour) and v_hhmm >= public.reglage('heure_fin_brief_matin')
        and not exists (select 1 from public.alertes a where a.regle = 'brief_matin' and a.cle = v_jour::text) then
    -- C20 : fenêtre passée sans brief (collecte en retard, route en panne, mise en service
    -- tardive) : aucun brief pour ce jour, et le journal de l'exécution le dit.
    v_motifs := v_motifs || format('brief non produit : fenêtre dépassée (de %s à %s exclu, heure de Paris)',
      public.reglage('heure_brief_matin')::int, public.reglage('heure_fin_brief_matin')::int);
  end if;

  update public.alertes_executions set motifs = v_motifs, nb_creees = v_creees where id = p_execution;
  return query select false, v_creees, v_motifs;
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique ; le serveur lit, et n'écrit que par les fonctions de saisie.
-- ---------------------------------------------------------------------------

revoke all on public.objectifs_mensuels from public, anon, authenticated, service_role;
grant select on public.objectifs_mensuels to service_role;

revoke all on function
  public.journaliser_objectif(), public.poser_auteur_objectif(text), public.enregistrer_objectif(text, text, date, numeric), public.supprimer_objectif(text, text, date),
  public.liste_objectifs(date), public.journal_reglages(integer), public.objectifs_periode(date, date), public.objectif_equipe_mois(date),
  public.projection_lignes(date, date, date), public.ca_par_jour(date, date, date), public.ca_semaine_par_jour(date, date), public.courbe_mois(date, date),
  public.statut_objectif(numeric, numeric, integer, integer, integer, boolean), public.avancement_par_personne(text, date, date),
  public.moyennes_activite_semaine(date, date), public.rythme_appels_semaine(date, date), public.historique_statistiques(date), public.disponibilite_n1(),
  public.constat_periode(text, timestamptz, date), public.constat_historique(timestamptz)
from public, anon, authenticated, service_role;

grant execute on function
  public.enregistrer_objectif(text, text, date, numeric), public.supprimer_objectif(text, text, date),
  public.liste_objectifs(date), public.journal_reglages(integer), public.objectifs_periode(date, date), public.objectif_equipe_mois(date),
  public.projection_lignes(date, date, date), public.ca_par_jour(date, date, date), public.ca_semaine_par_jour(date, date), public.courbe_mois(date, date),
  public.statut_objectif(numeric, numeric, integer, integer, integer, boolean), public.avancement_par_personne(text, date, date),
  public.moyennes_activite_semaine(date, date), public.rythme_appels_semaine(date, date), public.historique_statistiques(date), public.disponibilite_n1(),
  public.constat_periode(text, timestamptz, date), public.constat_historique(timestamptz)
to service_role;
