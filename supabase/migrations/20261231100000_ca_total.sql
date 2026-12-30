-- Lot 9.8 : le CA total (toutes les ventes), affiché à côté du CA de l'équipe.
--
-- Total = bloc « total » de ca_par_ligne : équipe, freelances, non attribué (Direct DPC, ancien
-- commercial, nom inconnu) et en attente (décision de Déthié du 30/12/2026). Aucune règle nouvelle,
-- et aucune fonction existante n'est modifiée : trois lectures d'écran s'ajoutent
-- (tests/base/ca-total.test.ts compare la base avant et après).
-- Objectif, projection, statut, alertes et brief restent calculés sur l'équipe seule.

-- Lignes de comparaison_ca (C15), telles quelles, plus une ligne « total » : la somme de ses trois blocs.
-- Le bloc « en attente » n'y manque pas : il n'existe que pour les ventes d'aujourd'hui, jamais comparées.
-- Écart en pourcentage : même formule et même arrondi que chaque ligne de comparaison_ca.
create function public.comparaison_ca_avec_total(p_reference text, p_jour date default null, p_aujourdhui date default null)
returns table (
  reference text, debut date, fin date, ref_debut date, ref_fin date, k integer, k_reference integer,
  dernier_jour date, ref_dernier_jour date, disponible boolean, motif text, couverture date,
  bloc text, ligne text, commercial_record_id text, nom text,
  ca numeric(12, 2), ca_reference numeric(12, 2), ecart numeric(12, 2), ecart_pct numeric(12, 1), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with c as materialized (
    select x.* from public.comparaison_ca(p_reference, p_jour, p_aujourdhui) x
  ),
  t as (
    select c.reference, c.debut, c.fin, c.ref_debut, c.ref_fin, c.k, c.k_reference, c.dernier_jour, c.ref_dernier_jour,
           c.disponible, c.motif, c.couverture, sum(c.ca) as ca, sum(c.ca_reference) as ca_ref
      from c where c.ligne = 'total'
     group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
  )
  select l.* from (
    select c.* from c
    union all
    select t.reference, t.debut, t.fin, t.ref_debut, t.ref_fin, t.k, t.k_reference, t.dernier_jour, t.ref_dernier_jour,
           t.disponible, t.motif, t.couverture, 'total', 'total', null, null,
           t.ca::numeric(12, 2), t.ca_ref::numeric(12, 2), (t.ca - t.ca_ref)::numeric(12, 2),
           case when t.ca_ref > 0 then (floor((t.ca - t.ca_ref) * 1000 / t.ca_ref + 0.5) / 10)::numeric(12, 1) end, 90
      from t
  ) l
   order by l.ordre, l.nom;
$$;

-- Jour ouvré précédent : mêmes lignes de ca_jour que ca_jour_ouvre_precedent, avec le bloc « total ».
create function public.ca_jour_precedent_avec_total(p_jour date default null, p_aujourdhui date default null)
returns table (jour date, ca_equipe numeric(12, 2), ca_total numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  )
  select c.jour, max(c.ca) filter (where c.bloc = 'equipe'), max(c.ca) filter (where c.bloc = 'total')
    from p cross join lateral public.ca_jour(public.jour_ouvre_precedent(coalesce(p_jour, p.auj)), p.auj) c
   where c.ligne = 'total'
   group by c.jour;
$$;

-- Chiffres clés de l'Historique (C39) pour toutes les ventes. Les semaines, leur disponibilité et leur
-- semaine N-1 viennent de historique_hebdo ; dernière et meilleure semaine : règles de historique_statistiques.
create function public.historique_total(p_aujourdhui date default null)
returns table (
  derniere_lundi date, derniere_ca numeric(12, 2), derniere_ca_n1 numeric(12, 2), derniere_ecart_pct numeric(12, 1),
  meilleure_lundi date, meilleure_ca numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  with semaines as materialized (
    select h.lundi, h.lundi_n1, h.n1_disponible
      from public.historique_hebdo(p_aujourdhui) h
     where h.bloc = 'equipe' and h.ligne = 'total' and h.disponible and not h.en_cours
  ),
  ventes as materialized (
    select date_trunc('week', t.date_ca::timestamp)::date as lundi, sum(t.montant_final) as ca
      from public.airtable_transactions t
     where t.date_ca >= (select least(min(s.lundi), min(s.lundi_n1)) from semaines s)
     group by 1
  ),
  h as (
    select s.lundi, coalesce(v.ca, 0) as ca, case when s.n1_disponible then coalesce(n.ca, 0) end as ca_n1
      from semaines s
      left join ventes v on v.lundi = s.lundi
      left join ventes n on n.lundi = s.lundi_n1
  ),
  derniere as (select h.* from h order by h.lundi desc limit 1),
  meilleure as (select h.* from h order by h.ca desc, h.lundi desc limit 1)
  select d.lundi, d.ca::numeric(12, 2), d.ca_n1::numeric(12, 2),
         case when d.ca_n1 > 0 then (floor((d.ca - d.ca_n1) * 1000 / d.ca_n1 + 0.5) / 10)::numeric(12, 1) end,
         m.lundi, m.ca::numeric(12, 2)
    from derniere d cross join meilleure m;
$$;

-- Droits : rien pour l'API publique, lecture par le serveur seul.
revoke all on function
  public.comparaison_ca_avec_total(text, date, date), public.ca_jour_precedent_avec_total(date, date), public.historique_total(date)
from public, anon, authenticated, service_role;

grant execute on function
  public.comparaison_ca_avec_total(text, date, date), public.ca_jour_precedent_avec_total(date, date), public.historique_total(date)
to service_role;
