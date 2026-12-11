-- Lot 4 (partie non bloquante) : comparaisons à périmètre égal, vue mois,
-- historique hebdomadaire, moyennes d'activité. Chaque indicateur est défini UNE
-- fois ici (CLAUDE.md) et s'appuie sur les fonctions de base des lots 2 et 3 :
-- ca_attribue (attribution du CA, C1, C2, D3, D4), ca_par_ligne (CA par ligne),
-- appels_sortants (appels C3, C5, C10), est_jour_ouvre (C6). Aucun second calcul
-- du CA ni des appels.
--
-- Règles (docs/cadrage.md, §4) :
--   C11 projection de fin de semaine, C12 projection de fin de mois : une seule
--       implémentation, projection_equipe ;
--   C13 ventes et panier moyen ;
--   C14 même semaine ISO N-1 ;
--   C15 comparaisons à périmètre égal (brief) et couverture N-1 (D1).
-- Toutes les fonctions sont SECURITY INVOKER (droits de l'appelant, RLS en place).

-- ---------------------------------------------------------------------------
-- Couverture du CA (D1) et calendrier
-- ---------------------------------------------------------------------------

-- Début de couverture N-1 (Q21, décision de Déthié du 11/12/2026) : la table
-- Transactions est incomplète en décembre 2025 et janvier 2026 (docs/reconnaissance.md
-- §6). Réglage en base, modifiable sans code : il pourra être reculé si ces mois sont
-- complétés dans Airtable. La table reglages ne stocke que des nombres : la date y est
-- écrite AAAAMMJJ, et un contrôle refuse toute valeur qui n'est pas une date réelle.
insert into public.reglages (cle, valeur, unite, libelle) values
  ('debut_couverture_n1', 20260201, 'date (AAAAMMJJ)',
   'Début de couverture des comparaisons N-1 : Transactions incomplète avant cette date (Q21)');

alter table public.reglages add constraint reglages_date_check check (
  unite <> 'date (AAAAMMJJ)'
  or (valeur = trunc(valeur)
      and make_date(floor(valeur / 10000)::int, (floor(valeur / 100)::int % 100), (floor(valeur)::int % 100)) is not null)
);

-- Premier jour (heure de Paris) couvert pour le CA : la plus tardive entre le réglage
-- debut_couverture_n1 et le jour de la plus ancienne heure de création native
-- (createdTime) collectée. Fail-closed : sans réglage ou sans transaction, null, et
-- rien n'est couvert.
create function public.couverture_ca() returns date
  language sql stable security invoker set search_path = ''
as $$
  with reglage as (
    select make_date(floor(r.valeur / 10000)::int, (floor(r.valeur / 100)::int % 100), (floor(r.valeur)::int % 100)) as jour
      from public.reglages r where r.cle = 'debut_couverture_n1'
  ),
  donnees as (
    select public.jour_paris(min(t.cree_le)) as jour from public.airtable_transactions t
  )
  select case when (select jour from reglage) is null or d.jour is null then null
              else greatest((select jour from reglage), d.jour) end
    from donnees d;
$$;

-- Une période est couverte si elle commence le jour de la couverture ou après :
-- une période qui commence avant, même d'un jour, ne l'est pas (C15).
create function public.periode_couverte(p_debut date) returns boolean
  language sql stable security invoker set search_path = ''
as $$
  select coalesce(p_debut >= public.couverture_ca(), false);
$$;

-- C14 : lundi de la même semaine ISO (même numéro) de l'année ISO précédente ;
-- null si cette semaine n'existe pas (semaine 53 face à une année de 52 semaines).
create function public.lundi_semaine_n1(p_jour date) returns date
  language sql immutable security invoker set search_path = ''
as $$
  with s as (
    select date_trunc('week', p_jour::timestamp)::date as lundi
  ),
  c as (
    select extract(isoyear from s.lundi)::int as annee, extract(week from s.lundi)::int as semaine from s
  ),
  n as (
    select c.annee, date_trunc('week', make_date(c.annee - 1, 1, 4)::timestamp)::date + (c.semaine - 1) * 7 as lundi from c
  )
  select case when extract(isoyear from n.lundi)::int = n.annee - 1 then n.lundi end from n;
$$;

-- Jours ouvrés (C6) d'un intervalle, numérotés 1, 2, 3… dans l'ordre : le rang sert
-- à prendre « les k premiers jours ouvrés » d'une période.
create function public.jours_ouvres(p_debut date, p_fin date) returns table (jour date, rang integer)
  language sql immutable security invoker set search_path = ''
as $$
  select d::date, (row_number() over (order by d))::int
    from generate_series(p_debut::timestamp, p_fin::timestamp, interval '1 day') d
   where public.est_jour_ouvre(d::date);
$$;

-- ---------------------------------------------------------------------------
-- Projection (C11 et C12) : une seule implémentation pour la semaine et le mois
-- ---------------------------------------------------------------------------

-- Projection du CA de l'équipe sur une période [p_debut, p_fin], le jour en cours
-- n'étant pas terminé :
--   n          = jours ouvrés de la période strictement avant aujourd'hui ;
--   rythme     = CA des jours ouvrés terminés / n ;
--   projection = CA de tous les jours terminés (ouvrés, fériés, week-end)
--              + rythme × jours ouvrés non terminés (aujourd'hui compris s'il est ouvré) ;
--   n = 0 : pas de projection (null), jamais de division par zéro.
-- Centimes entiers, un seul arrondi au centime à la fin, demi vers le haut.
-- projection_disponible_le : premier jour où n ≥ 1, c'est-à-dire le lendemain du
-- premier jour ouvré de la période (null si la période n'a aucun jour ouvré).
create function public.projection_equipe(p_debut date, p_fin date, p_aujourdhui date)
returns table (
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
  centimes as (
    select coalesce(sum((v.montant_final * 100)::bigint) filter (where v.date_ca < p_aujourdhui), 0)::bigint as termines,
           coalesce(sum((v.montant_final * 100)::bigint)
                      filter (where v.date_ca < p_aujourdhui and public.est_jour_ouvre(v.date_ca)), 0)::bigint as ouvres_termines
      from public.ca_attribue(p_debut, p_fin, p_aujourdhui) v
     where v.bloc = 'equipe'
  )
  select j.periode, j.termines, j.restants,
         (c.termines / 100.0)::numeric(12, 2),
         (c.ouvres_termines / 100.0)::numeric(12, 2),
         case when j.termines > 0
              then (floor(c.ouvres_termines::numeric / j.termines + 0.5) / 100)::numeric(12, 2) end,
         case when j.termines > 0
              then ((c.termines + floor(c.ouvres_termines::numeric * j.restants / j.termines + 0.5)) / 100)::numeric(12, 2) end,
         j.premier + 1
    from jours j, centimes c;
$$;

-- Synthèse de la semaine (lot 2), recâblée sur projection_equipe (C11 inchangée) ;
-- ajoute projection_disponible_le, pour remplacer le libellé « Projection disponible
-- demain », faux pour une semaine à venir ou un lundi férié.
drop function public.synthese_semaine(date, date);

create function public.synthese_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, aujourdhui date, ca_equipe numeric(12, 2), objectif numeric(12, 2),
  reste_a_faire numeric(12, 2), jours_ouvres_semaine integer, jours_ouvres_termines integer,
  jours_ouvres_restants integer, ca_jours_termines numeric(12, 2), ca_jours_ouvres_termines numeric(12, 2),
  rythme numeric(12, 2), projection numeric(12, 2), projection_disponible_le date
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.aujourdhui)::timestamp)::date as lundi, p.aujourdhui from p
  ),
  equipe as (
    select l.ca from s cross join lateral public.ca_par_ligne(s.lundi, s.lundi + 6, s.aujourdhui) l
     where l.bloc = 'equipe' and l.ligne = 'total'
  ),
  objectif as (
    select (select r.valeur from public.reglages r where r.cle = 'objectif_equipe_hebdo') as valeur
  )
  select s.lundi, s.lundi + 6, s.aujourdhui, e.ca, o.valeur, greatest(o.valeur - e.ca, 0)::numeric(12, 2),
         pr.jours_ouvres_periode, pr.jours_ouvres_termines, pr.jours_ouvres_restants,
         pr.ca_jours_termines, pr.ca_jours_ouvres_termines, pr.rythme, pr.projection, pr.projection_disponible_le
    from s
    cross join equipe e
    cross join objectif o
    cross join lateral public.projection_equipe(s.lundi, s.lundi + 6, s.aujourdhui) pr;
$$;

-- Synthèse du mois calendaire contenant p_jour (C12) : CA de l'équipe à date
-- (aujourd'hui compris) et projection de fin de mois.
create function public.synthese_mois(p_jour date default null, p_aujourdhui date default null)
returns table (
  debut date, fin date, aujourdhui date, ca_equipe numeric(12, 2),
  jours_ouvres_periode integer, jours_ouvres_termines integer, jours_ouvres_restants integer,
  ca_jours_termines numeric(12, 2), ca_jours_ouvres_termines numeric(12, 2), rythme numeric(12, 2),
  projection numeric(12, 2), projection_disponible_le date
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  m as (
    select date_trunc('month', coalesce(p_jour, p.aujourdhui)::timestamp)::date as debut, p.aujourdhui from p
  ),
  b as (
    select m.debut, (m.debut + interval '1 month')::date - 1 as fin, m.aujourdhui from m
  ),
  equipe as (
    select l.ca from b cross join lateral public.ca_par_ligne(b.debut, b.fin, b.aujourdhui) l
     where l.bloc = 'equipe' and l.ligne = 'total'
  )
  select b.debut, b.fin, b.aujourdhui, e.ca, pr.*
    from b
    cross join equipe e
    cross join lateral public.projection_equipe(b.debut, b.fin, b.aujourdhui) pr;
$$;

-- ---------------------------------------------------------------------------
-- Ventes et panier moyen (C13)
-- ---------------------------------------------------------------------------

-- Lignes de CA d'une période (ca_par_ligne, lot 2), complétées du nombre de ventes et
-- du panier moyen :
--   vente        = transaction de type Inscription ou Devis (code traduit de l'ID
--                  d'option à la collecte, jamais du nom) au montant final > 0 ;
--   panier_moyen = CA net de la ligne (désinscriptions déduites, C1) / nombre de
--                  ventes, arrondi une fois au centime, demi vers le haut ;
--                  null sans vente (ni division par zéro, ni 0 €).
create function public.ventes_par_ligne(p_debut date, p_fin date, p_aujourdhui date)
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer,
  nb_ventes integer, panier_moyen numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with v as (
    select a.bloc, a.commercial_record_id,
           (t.type in ('inscription', 'devis') and coalesce(a.montant_final, 0) > 0) as vente
      from public.ca_attribue(p_debut, p_fin, p_aujourdhui) a
      join public.airtable_transactions t on t.record_id = a.record_id
  ),
  par_commercial as (
    select v.commercial_record_id, (count(*) filter (where v.vente))::int as n
      from v where v.commercial_record_id is not null group by v.commercial_record_id
  ),
  par_bloc as (
    select v.bloc, (count(*) filter (where v.vente))::int as n from v group by v.bloc
  ),
  total as (
    select (count(*) filter (where v.vente))::int as n from v
  ),
  lignes as (
    select l.*,
           coalesce(case when l.ligne = 'commercial'
                           then (select pc.n from par_commercial pc where pc.commercial_record_id = l.commercial_record_id)
                         when l.bloc = 'total' then (select t.n from total t)
                         else (select pb.n from par_bloc pb where pb.bloc = l.bloc) end, 0) as n
      from public.ca_par_ligne(p_debut, p_fin, p_aujourdhui) l
  )
  select l.bloc, l.ligne, l.commercial_record_id, l.nom, l.perimetre, l.ca, l.ca_week_end, l.nb_transactions,
         l.n, case when l.n > 0 then (floor(l.ca * 100 / l.n + 0.5) / 100)::numeric(12, 2) end, l.ordre
    from lignes l;
$$;

-- ---------------------------------------------------------------------------
-- Objectifs mensuels (source : Q7, ouverte) : table créée vide, droits serveur seuls.
-- Aucun objectif inventé, aucune saisie avant le lot 7 ; ni % d'atteinte ni reste à
-- faire tant que leur règle n'est pas fixée.
-- ---------------------------------------------------------------------------

create table public.objectifs_mensuels (
  commercial_record_id text not null,
  mois                 date not null,
  montant              numeric(12, 2) not null,
  modifie_le           timestamptz not null default now(),
  primary key (commercial_record_id, mois),
  constraint objectifs_mensuels_mois_check check (mois = date_trunc('month', mois::timestamp)::date),
  constraint objectifs_mensuels_montant_check check (montant >= 0)
);

comment on table public.objectifs_mensuels is
  'Objectif de CA mensuel par commercial (source à fixer, Q7). Vide au lot 4 ; saisie au lot 7.';

alter table public.objectifs_mensuels enable row level security;

-- Vue mois : lignes de CA à date du mois calendaire (aujourd'hui compris), ventes,
-- panier moyen et objectif du commercial s'il est renseigné (sinon null).
create function public.ca_mois(p_jour date default null, p_aujourdhui date default null)
returns table (
  debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer, nb_ventes integer,
  panier_moyen numeric(12, 2), objectif numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  m as (
    select date_trunc('month', coalesce(p_jour, p.aujourdhui)::timestamp)::date as debut, p.aujourdhui from p
  ),
  b as (
    select m.debut, (m.debut + interval '1 month')::date - 1 as fin, m.aujourdhui from m
  )
  select b.debut, b.fin, v.bloc, v.ligne, v.commercial_record_id, v.nom, v.perimetre, v.ca, v.ca_week_end,
         v.nb_transactions, v.nb_ventes, v.panier_moyen, o.montant, v.ordre
    from b
    cross join lateral public.ventes_par_ligne(b.debut, b.fin, b.aujourdhui) v
    left join public.objectifs_mensuels o
      on v.ligne = 'commercial' and o.commercial_record_id = v.commercial_record_id and o.mois = b.debut
   order by v.ordre, v.nom;
$$;

-- CA de l'équipe par jour du mois, pour la courbe des jours ouvrés : chaque jour est
-- marqué ouvré, férié (libellé) ou week-end ; un jour à venir n'a pas de valeur
-- (null, jamais 0) ; aujourd'hui a son CA à date, marqué non terminé.
create function public.ca_mois_par_jour(p_jour date default null, p_aujourdhui date default null)
returns table (jour date, ouvre boolean, ferie text, week_end boolean, termine boolean, ca_equipe numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  m as (
    select date_trunc('month', coalesce(p_jour, p.aujourdhui)::timestamp)::date as debut, p.aujourdhui from p
  ),
  b as (
    select m.debut, (m.debut + interval '1 month')::date - 1 as fin, m.aujourdhui from m
  ),
  jours as (
    select d::date as jour from b cross join generate_series(b.debut::timestamp, b.fin::timestamp, interval '1 day') d
  ),
  ventes as (
    select v.date_ca, sum(v.montant_final) as somme
      from b cross join lateral public.ca_attribue(b.debut, b.fin, b.aujourdhui) v
     where v.bloc = 'equipe'
     group by v.date_ca
  )
  select j.jour,
         public.est_jour_ouvre(j.jour),
         (select f.libelle from public.jours_feries(extract(year from j.jour)::int) f where f.jour = j.jour),
         extract(isodow from j.jour) >= 6,
         j.jour < b.aujourdhui,
         case when j.jour <= b.aujourdhui then coalesce(ve.somme, 0)::numeric(12, 2) end
    from jours j
    cross join b
    left join ventes ve on ve.date_ca = j.jour
   order by j.jour;
$$;

-- ---------------------------------------------------------------------------
-- Comparaisons à périmètre égal (brief, C15)
-- ---------------------------------------------------------------------------

-- Compare le CA des k premiers jours ouvrés TERMINÉS de la période en cours (semaine
-- du lundi au dimanche, ou mois calendaire, contenant p_jour) au CA des k premiers
-- jours ouvrés de la période de référence :
--   semaine_precedente, semaine_n1 (même semaine ISO, C14), mois_precedent, mois_n1.
-- Le CA du week-end et des fériés n'entre d'aucun côté ; aujourd'hui n'est pas écoulé.
-- La référence a moins de k jours ouvrés : tous ses jours ouvrés (k_reference < k).
-- Pas de comparaison (motif, ca_reference / ecart / ecart_pct null) si :
--   aucun_jour_ecoule       k = 0 ;
--   semaine_absente_n1      la semaine ISO n'existe pas en N-1 ;
--   reference_non_couverte  la référence commence avant la couverture du CA (D1).
-- ecart en euros ; ecart_pct à une décimale, demi vers le haut, seulement si la
-- référence est strictement positive.
-- Lignes : chaque commercial affiché (blocs Équipe et Freelances du lot 2), puis le
-- total des blocs equipe, freelances et non_attribue.
create function public.comparaison_ca(p_reference text, p_jour date default null, p_aujourdhui date default null)
returns table (
  reference text, debut date, fin date, ref_debut date, ref_fin date, k integer, k_reference integer,
  dernier_jour date, ref_dernier_jour date, disponible boolean, motif text, couverture date,
  bloc text, ligne text, commercial_record_id text, nom text,
  ca numeric(12, 2), ca_reference numeric(12, 2), ecart numeric(12, 2), ecart_pct numeric(12, 1), ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_reference is null or p_reference not in ('semaine_precedente', 'semaine_n1', 'mois_precedent', 'mois_n1') then
    raise exception 'comparaison_ca : référence inconnue « % »', p_reference;
  end if;

  return query
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  per as (
    select p.auj,
           case when p_reference like 'semaine%'
                then date_trunc('week', coalesce(p_jour, p.auj)::timestamp)::date
                else date_trunc('month', coalesce(p_jour, p.auj)::timestamp)::date end as debut
      from p
  ),
  per2 as (
    select per.auj, per.debut,
           case when p_reference like 'semaine%' then per.debut + 6
                else (per.debut + interval '1 month')::date - 1 end as fin,
           case p_reference
             when 'semaine_precedente' then per.debut - 7
             when 'semaine_n1' then public.lundi_semaine_n1(per.debut)
             when 'mois_precedent' then (per.debut - interval '1 month')::date
             else (per.debut - interval '1 year')::date
           end as ref_debut
      from per
  ),
  b as (
    select per2.*,
           case when per2.ref_debut is null then null::date
                when p_reference like 'semaine%' then per2.ref_debut + 6
                else (per2.ref_debut + interval '1 month')::date - 1 end as ref_fin
      from per2
  ),
  courant as (
    select o.jour from b cross join lateral public.jours_ouvres(b.debut, b.fin) o where o.jour < b.auj
  ),
  kk as (
    select count(*)::int as k, max(c.jour) as dernier from courant c
  ),
  reference_jours as (
    select o.jour from b cross join kk cross join lateral public.jours_ouvres(b.ref_debut, b.ref_fin) o where o.rang <= kk.k
  ),
  kr as (
    select count(*)::int as k, max(r.jour) as dernier from reference_jours r
  ),
  etat as (
    select public.couverture_ca() as couverture,
           case when kk.k = 0 then 'aucun_jour_ecoule'
                when b.ref_debut is null then 'semaine_absente_n1'
                when not public.periode_couverte(b.ref_debut) then 'reference_non_couverte' end as motif
      from b cross join kk
  ),
  v_courant as (
    select v.bloc, v.commercial_record_id, v.montant_final
      from b cross join lateral public.ca_attribue(b.debut, b.fin, b.auj) v
     where v.date_ca in (select c.jour from courant c)
  ),
  v_reference as (
    select v.bloc, v.commercial_record_id, v.montant_final
      from b cross join lateral public.ca_attribue(b.ref_debut, b.ref_fin, b.auj) v
     where v.date_ca in (select r.jour from reference_jours r)
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30)
  ),
  lignes as (
    select pe.bloc, 'commercial'::text as ligne, pe.record_id, pe.hubspot_name as nom,
           (select coalesce(sum(x.montant_final), 0) from v_courant x where x.commercial_record_id = pe.record_id) as ca,
           (select coalesce(sum(x.montant_final), 0) from v_reference x where x.commercial_record_id = pe.record_id) as ca_ref,
           bl.ordre
      from personnes pe join blocs bl on bl.bloc = pe.bloc
    union all
    select bl.bloc, 'total', null, null,
           (select coalesce(sum(x.montant_final), 0) from v_courant x where x.bloc = bl.bloc),
           (select coalesce(sum(x.montant_final), 0) from v_reference x where x.bloc = bl.bloc),
           bl.ordre + 5
      from blocs bl
  )
  select p_reference, b.debut, b.fin, b.ref_debut, b.ref_fin, kk.k, kr.k, kk.dernier, kr.dernier,
         e.motif is null, e.motif, e.couverture,
         l.bloc, l.ligne, l.record_id, l.nom,
         l.ca::numeric(12, 2),
         case when e.motif is null then l.ca_ref::numeric(12, 2) end,
         case when e.motif is null then (l.ca - l.ca_ref)::numeric(12, 2) end,
         case when e.motif is null and l.ca_ref > 0
              then (floor((l.ca - l.ca_ref) * 1000 / l.ca_ref + 0.5) / 10)::numeric(12, 1) end,
         l.ordre
    from lignes l cross join b cross join kk cross join kr cross join etat e
   order by l.ordre, l.nom;
end;
$$;

-- ---------------------------------------------------------------------------
-- Historique hebdomadaire sur 12 mois glissants, superposé à N-1
-- ---------------------------------------------------------------------------

-- 52 semaines (lundi au dimanche) : la semaine en cours et les 51 précédentes. Pour
-- chaque semaine, le CA de chaque commercial affiché et des blocs equipe et
-- freelances (même attribution que ca_semaine), et le CA de la même semaine ISO
-- N-1 (C14). Une semaine non couverte (D1), d'un côté ou de l'autre, n'a pas de
-- valeur (null, jamais 0) : disponible / n1_disponible faux, motif_n1 renseigné.
create function public.historique_hebdo(p_aujourdhui date default null)
returns table (
  lundi date, semaine_iso integer, annee_iso integer, en_cours boolean, disponible boolean,
  lundi_n1 date, n1_disponible boolean, motif_n1 text,
  bloc text, ligne text, commercial_record_id text, nom text, ca numeric(12, 2), ca_n1 numeric(12, 2), ordre integer,
  couverture date
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  s as (
    select date_trunc('week', p.auj::timestamp)::date - 7 * g as lundi, p.auj
      from p cross join generate_series(0, 51) g
  ),
  sem as (
    select s.lundi, s.auj,
           extract(week from s.lundi)::int as semaine_iso,
           extract(isoyear from s.lundi)::int as annee_iso,
           (s.auj between s.lundi and s.lundi + 6) as en_cours,
           public.periode_couverte(s.lundi) as disponible,
           public.lundi_semaine_n1(s.lundi) as lundi_n1
      from s
  ),
  sem2 as (
    select sem.*,
           case when sem.lundi_n1 is null then 'semaine_absente_n1'
                when not public.periode_couverte(sem.lundi_n1) then 'reference_non_couverte' end as motif_n1
      from sem
  ),
  bornes as (
    select min(x.lundi) as d, max(x.lundi) + 6 as f, min(x.lundi_n1) as dn, max(x.lundi_n1) + 6 as fn, min(x.auj) as auj from sem2 x
  ),
  v as (
    select date_trunc('week', a.date_ca::timestamp)::date as lundi, a.bloc, a.commercial_record_id, a.montant_final
      from bornes cross join lateral public.ca_attribue(bornes.d, bornes.f, bornes.auj) a
  ),
  vn as (
    select date_trunc('week', a.date_ca::timestamp)::date as lundi, a.bloc, a.commercial_record_id, a.montant_final
      from bornes cross join lateral public.ca_attribue(bornes.dn, bornes.fn, bornes.auj) a
  ),
  agg_c as (select v.lundi, v.commercial_record_id, sum(v.montant_final) as s from v where v.commercial_record_id is not null group by 1, 2),
  agg_b as (select v.lundi, v.bloc, sum(v.montant_final) as s from v group by 1, 2),
  agg_cn as (select vn.lundi, vn.commercial_record_id, sum(vn.montant_final) as s from vn where vn.commercial_record_id is not null group by 1, 2),
  agg_bn as (select vn.lundi, vn.bloc, sum(vn.montant_final) as s from vn group by 1, 2),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20)
  ),
  cles as (
    select public.bloc_du_perimetre(c.perimetre) as bloc, 'commercial'::text as ligne, c.record_id, c.hubspot_name as nom, bl.ordre
      from public.airtable_commerciaux c
      join blocs bl on bl.bloc = public.bloc_du_perimetre(c.perimetre)
     where c.statut = 'actif'
    union all
    select bl.bloc, 'total', null, null, bl.ordre + 5 from blocs bl
  )
  select w.lundi, w.semaine_iso, w.annee_iso, w.en_cours, w.disponible, w.lundi_n1, w.motif_n1 is null, w.motif_n1,
         k.bloc, k.ligne, k.record_id, k.nom,
         case when w.disponible then coalesce(case when k.ligne = 'commercial' then ac.s else ab.s end, 0)::numeric(12, 2) end,
         case when w.motif_n1 is null then coalesce(case when k.ligne = 'commercial' then acn.s else abn.s end, 0)::numeric(12, 2) end,
         k.ordre,
         public.couverture_ca()
    from sem2 w
    cross join cles k
    left join agg_c ac on k.ligne = 'commercial' and ac.lundi = w.lundi and ac.commercial_record_id = k.record_id
    left join agg_b ab on k.ligne = 'total' and ab.lundi = w.lundi and ab.bloc = k.bloc
    left join agg_cn acn on k.ligne = 'commercial' and acn.lundi = w.lundi_n1 and acn.commercial_record_id = k.record_id
    left join agg_bn abn on k.ligne = 'total' and abn.lundi = w.lundi_n1 and abn.bloc = k.bloc
   order by w.lundi, k.ordre, k.nom;
$$;

-- ---------------------------------------------------------------------------
-- Moyennes d'activité de la semaine (brief), sur les appels du lot 3
-- ---------------------------------------------------------------------------

-- Par commercial affiché en activité (bloc_activite : Équipe hors « CA seulement »,
-- C7 ; Freelances, C8), sur les appels sortants gardés après dédoublonnage C3
-- (appels_sortants), rattachés à leur jour de Paris :
--   n                          = jours ouvrés de la semaine terminés (avant aujourd'hui) ;
--   appels_par_jour            = appels des jours ouvrés terminés / n, une décimale ;
--   duree_par_jour_secondes    = temps de conversation des jours ouvrés terminés / n,
--                                à la seconde ;
--   heure_moyenne_premier_appel = moyenne, sur les jours ouvrés terminés ayant au
--                                moins un appel (jours_avec_appel), de l'heure de
--                                Paris du premier appel, arrondie à la seconde puis
--                                affichée HH:MM ;
--   hors jours ouvrés          = appels du week-end et des fériés de la semaine, à part.
-- n = 0 : moyennes null. Arrondis demi vers le haut, une seule fois.
create function public.moyennes_activite_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, jours_ouvres_termines integer, bloc text, commercial_record_id text, nom text,
  appels_jours_ouvres integer, duree_jours_ouvres_secondes integer, appels_par_jour numeric(8, 1),
  duree_par_jour_secondes integer, heure_moyenne_premier_appel text, jours_avec_appel integer,
  appels_hors_jours_ouvres integer, duree_hors_jours_ouvres_secondes integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.auj)::timestamp)::date as lundi, p.auj from p
  ),
  n as (
    select count(*)::int as n from s cross join lateral public.jours_ouvres(s.lundi, s.lundi + 6) o where o.jour < s.auj
  ),
  appels as (
    select a.commercial_record_id, a.debut, a.duree_conversation, public.jour_paris(a.debut) as jour
      from s
      cross join lateral public.appels_sortants(s.lundi::timestamp at time zone 'Europe/Paris',
                                                (s.lundi + 7)::timestamp at time zone 'Europe/Paris') a
     where a.doublon_de is null and a.commercial_record_id is not null
  ),
  classes as (
    select a.*, public.est_jour_ouvre(a.jour) as ouvre, a.jour < s.auj as termine from appels a cross join s
  ),
  agg as (
    select c.commercial_record_id,
           (count(*) filter (where c.ouvre and c.termine))::int as nb_jo,
           coalesce(sum(c.duree_conversation) filter (where c.ouvre and c.termine), 0) as duree_jo,
           (count(*) filter (where not c.ouvre))::int as nb_hjo,
           coalesce(sum(c.duree_conversation) filter (where not c.ouvre), 0) as duree_hjo
      from classes c group by c.commercial_record_id
  ),
  premiers as (
    select c.commercial_record_id, c.jour, min(c.debut) as premier
      from classes c where c.ouvre and c.termine group by c.commercial_record_id, c.jour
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
  )
  select s.lundi, s.lundi + 6, n.n, pe.bloc, pe.record_id, pe.hubspot_name,
         coalesce(ag.nb_jo, 0), floor(coalesce(ag.duree_jo, 0) + 0.5)::int,
         case when n.n > 0 then (floor(coalesce(ag.nb_jo, 0) * 10.0 / n.n + 0.5) / 10)::numeric(8, 1) end,
         case when n.n > 0 then floor(coalesce(ag.duree_jo, 0) / n.n + 0.5)::int end,
         to_char(make_interval(secs => pm.secondes::double precision), 'HH24:MI'),
         coalesce(pm.jours, 0),
         coalesce(ag.nb_hjo, 0), floor(coalesce(ag.duree_hjo, 0) + 0.5)::int,
         bl.ordre
    from personnes pe
    join blocs bl on bl.bloc = pe.bloc
    cross join s
    cross join n
    left join agg ag on ag.commercial_record_id = pe.record_id
    left join pm on pm.commercial_record_id = pe.record_id
   order by bl.ordre, pe.hubspot_name;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on public.objectifs_mensuels from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.objectifs_mensuels to service_role;
grant execute on function
  public.couverture_ca(),
  public.periode_couverte(date),
  public.lundi_semaine_n1(date),
  public.jours_ouvres(date, date),
  public.projection_equipe(date, date, date),
  public.synthese_semaine(date, date),
  public.synthese_mois(date, date),
  public.ventes_par_ligne(date, date, date),
  public.ca_mois(date, date),
  public.ca_mois_par_jour(date, date),
  public.comparaison_ca(text, date, date),
  public.historique_hebdo(date),
  public.moyennes_activite_semaine(date, date)
to service_role;
