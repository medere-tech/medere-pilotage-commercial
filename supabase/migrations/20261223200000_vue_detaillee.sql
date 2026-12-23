-- Lot 9, tranche 9.3.1a : ce que lira la Vue détaillée. Règles : docs/cadrage.md, C43 à C48.
-- Aucun écran n'appelle encore les fonctions nouvelles. Les chiffres viennent des fonctions déjà
-- recettées. Seule la spécialité du client est une donnée nouvelle (ADR-006 amendée le 22/12/2026).

alter table public.airtable_clients add column specialite text;
comment on column public.airtable_clients.specialite is
  'Spécialité du client (champ Airtable du même nom : celle de sa dernière inscription). Jamais de nom, de téléphone ni d''email (ADR-006).';

-- ---------------------------------------------------------------------------
-- Réglages nouveaux (C43)
-- ---------------------------------------------------------------------------

alter table public.reglages
  add constraint reglages_nombre_check check (unite not in ('contacts', 'devis') or (valeur = trunc(valeur) and valeur >= 1));

insert into public.reglages (cle, valeur, unite, libelle) values
  ('min_contacts_ecart_net', 30, 'contacts', 'Où ça décroche : nombre minimal de contacts, de clients ou d''inscriptions pour comparer une personne à l''équipe'),
  ('min_devis_ecart_net', 5, 'devis', 'Où ça décroche : nombre minimal de devis pour comparer une personne à l''équipe');

create or replace function public.liste_reglages(p_tous boolean default false)
  returns table (cle text, valeur numeric, unite text, libelle text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle, r.modifie_le
    from public.reglages r
   where coalesce(p_tous, false) or r.cle not in ('heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_devis_archive_jours',
                                              'seuil_mi_mois_pct', 'seuil_statut_retard_pct', 'seuil_ecart_net_pct', 'seuil_jour_decroche_pct',
                                              'min_contacts_ecart_net', 'min_devis_ecart_net')
   order by array_position(array[
             'objectif_equipe_hebdo', 'retard_collecte_heures', 'debut_couverture_n1', 'seuil_decroche_secondes',
             'heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_statut_retard_pct', 'seuil_jour_decroche_pct', 'seuil_ecart_net_pct', 'min_contacts_ecart_net', 'min_devis_ecart_net',
             'heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct', 'seuil_mi_mois_pct',
             'seuil_baisse_n1_pct', 'seuil_devis_jours', 'seuil_devis_archive_jours', 'jours_sans_vente',
             'heure_limite_premier_appel', 'seuil_baisse_activite_pct', 'jours_min_moyenne_activite',
             'delai_expiration_envoi_heures',
             'delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct'
           ]::text[], r.cle) nulls last, r.cle;
$$;

-- ---------------------------------------------------------------------------
-- C16 amendée : signature et délai moyen sur toute période, dates libres comprises.
-- Même calcul que le lot 5 ; seules les bornes viennent de bornes_periode.
-- ---------------------------------------------------------------------------

drop function public.signature_devis(text, date, date);

create function public.signature_devis(p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  periode text, debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text,
  nb_crees integer, nb_signes integer, taux_pct numeric(12, 1), delai_moyen_jours numeric(12, 1),
  nb_signes_sans_date integer, ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_jour date := coalesce(p_jour, p_aujourdhui, public.aujourdhui_paris());
  v_debut date;
  v_fin date;
begin
  select b.debut, b.fin into v_debut, v_fin from public.bornes_periode(p_periode, v_jour, p_du) b;

  return query
  with d as (
    select a.commercial_record_id, a.bloc, a.statut = 'signe' as signe,
           case when a.statut = 'signe' then a.date_signature - public.jour_paris(a.cree_le) end as delai
      from public.devis_attribues() a
     where a.statut is not null and public.jour_paris(a.cree_le) between v_debut and v_fin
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
    select p.bloc, 'commercial'::text as ligne, p.record_id, p.hubspot_name as nom,
           count(d.*)::int as crees, (count(*) filter (where d.signe))::int as signes,
           avg(d.delai) as delai, (count(*) filter (where d.signe and d.delai is null))::int as sans_date, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join d on d.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(d.*)::int, (count(*) filter (where d.signe))::int, avg(d.delai),
           (count(*) filter (where d.signe and d.delai is null))::int, bl.ordre + 5
      from blocs bl
      left join d on d.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null,
           count(*)::int, (count(*) filter (where d.signe))::int, avg(d.delai),
           (count(*) filter (where d.signe and d.delai is null))::int, 90
      from d
  )
  select p_periode, v_debut, v_fin, l.bloc, l.ligne, l.record_id, l.nom, l.crees, l.signes,
         case when l.crees > 0 then (floor(l.signes * 1000.0 / l.crees + 0.5) / 10)::numeric(12, 1) end,
         (floor(l.delai * 10 + 0.5) / 10)::numeric(12, 1),
         l.sans_date, l.ordre
    from lignes l
   order by l.ordre, l.nom;
end;
$$;

-- ---------------------------------------------------------------------------
-- C44 : devis en attente par ancienneté
-- ---------------------------------------------------------------------------

-- Ancienneté en durée écoulée, comme « à relancer » et l'archivage : un devis passe dans la
-- tranche suivante dès qu'il a PLUS de 7 fois 24 heures, puis plus de 30 fois 24 heures.
--   jusqu_a_7 | de_8_a_30 | de_31_a_90 (jusqu'à l'archivage) | archives (à part, C33)
create function public.devis_par_anciennete(p_maintenant timestamptz default now())
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, tranche text, nb_devis integer, montant numeric(12, 2), rang integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with d as (
    select e.commercial_record_id, e.bloc, e.montant_final,
           case when e.archive then 'archives'
                when p_maintenant - e.cree_le > interval '30 days' then 'de_31_a_90'
                when p_maintenant - e.cree_le > interval '7 days' then 'de_8_a_30'
                else 'jusqu_a_7' end as tranche
      from public.devis_envoyes(p_maintenant) e
  ),
  tranches (tranche, ordre) as (
    values ('jusqu_a_7', 1), ('de_8_a_30', 2), ('de_31_a_90', 3), ('archives', 4)
  ),
  lignes (bloc, ligne, commercial_record_id, nom, rang) as (
    select o.bloc, 'commercial', o.commercial_record_id, o.nom, o.rang from public.ordre_personnes() o
    union all
    select b.bloc, 'total', null, null, b.rang
      from (values ('equipe', 1001), ('freelances', 1002), ('non_attribue', 1003), ('total', 1004)) b(bloc, rang)
  )
  select l.bloc, l.ligne, l.commercial_record_id, l.nom, t.tranche,
         count(d.tranche)::int, coalesce(sum(d.montant_final), 0)::numeric(12, 2), l.rang, t.ordre
    from lignes l
    cross join tranches t
    left join d on d.tranche = t.tranche
      and case when l.ligne = 'commercial' then d.commercial_record_id = l.commercial_record_id else l.bloc in (d.bloc, 'total') end
   group by l.bloc, l.ligne, l.commercial_record_id, l.nom, t.tranche, l.rang, t.ordre
   order by l.rang, t.ordre;
$$;

-- ---------------------------------------------------------------------------
-- C45 : parts du CA par spécialité et par format, les 5 premières puis « Autres »
-- ---------------------------------------------------------------------------

-- Part = CA de la ligne ÷ CA de toutes les ventes du même périmètre, non renseigné compris.
-- type : valeur | autres | non_renseigne (à part : ce n'est ni une spécialité ni un format).
-- CA total nul ou négatif : pas de part.
create function public.parts_par_dimension(p_dimension text, p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text, type text, valeur text, nb_valeurs integer,
  ca numeric(12, 2), nb_transactions integer, part_pct numeric(12, 1), rang integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with c as (
    select x.*, coalesce(x.commercial_record_id, x.bloc) as cle,
           sum(x.ca) over (partition by coalesce(x.commercial_record_id, x.bloc)) as total,
           case when x.valeur is not null then
             row_number() over (partition by coalesce(x.commercial_record_id, x.bloc), x.valeur is null order by x.ca desc, x.valeur) end as place
      from public.ca_par_dimension(p_dimension, p_periode, p_jour, p_aujourdhui, p_du) x
  ),
  g as (
    select c.*, case when c.valeur is null then 'non_renseigne' when c.place <= 5 then 'valeur' else 'autres' end as type,
           case when c.valeur is null then 7 when c.place <= 5 then c.place else 6 end as rang
      from c
  )
  select min(g.debut), min(g.fin), min(g.bloc), min(g.ligne), min(g.commercial_record_id), min(g.nom), g.type,
         case when g.type = 'valeur' then min(g.valeur) end, count(g.valeur)::int,
         sum(g.ca)::numeric(12, 2), sum(g.nb_transactions)::int, public.pourcentage_1(sum(g.ca), min(g.total)), g.rang::int, min(g.ordre)
    from g
   group by g.cle, g.type, g.rang
   order by 14, 6, 5, 13;
$$;

-- ---------------------------------------------------------------------------
-- C46 : clients de l'année écoulée à réinscrire, spécialité et dernier appel
-- ---------------------------------------------------------------------------

-- Une ligne par numéro haché appelé (et une pour les appels sans numéro lisible) : dernier appel
-- sortant dédoublonné, et premier appel de chaque outil (couverture de C23). Une seule lecture
-- des appels pour les clients non appelés et pour la liste ci-dessous.
create function public.derniers_appels(p_maintenant timestamptz default now())
returns table (numero_hache text, dernier timestamptz, premier_aircall timestamptz, premier_flunter timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select a.numero_hache, max(a.debut),
         min(a.debut) filter (where a.source in ('aircall', 'aircall_hubspot')),
         min(a.debut) filter (where a.source = 'flunter')
    from public.appels_sortants('-infinity'::timestamptz, p_maintenant) a
   where a.doublon_de is null
   group by a.numero_hache;
$$;

-- clients_non_appeles : même définition (C23, lots 8 et 8 ter), le dernier appel venant de derniers_appels.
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
  with appels as materialized (
    select a.* from public.derniers_appels(p_maintenant) a
  ),
  couverture_sources as (
    select public.jour_paris(min(a.premier_aircall)) as aircall, public.jour_paris(min(a.premier_flunter)) as flunter from appels a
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
    select cr.client_record_id, cr.commercial_record_id, cr.bloc, cl.telephone_hache,
           greatest(cl.dernier_appel_aircall, d.dernier) as dernier
      from public.clients_reference(v_aujourdhui) cr
      join public.airtable_clients cl on cl.record_id = cr.client_record_id
      left join appels d on d.numero_hache = cl.telephone_hache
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

-- Page de clients à réinscrire, du plus gros montant de N-1 au plus petit. nb_total : nombre de
-- clients de la liste entière. dernier_appel : règle C23. etat_appel : appele | jamais | sans_numero.
-- Jamais de nom, de téléphone ni d'email (ADR-006) : l'identifiant ne sert qu'au lien Airtable.
create function public.clients_a_reinscrire_page(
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
    select c.* from c where c.rang > p_decalage and c.rang <= p_decalage + p_limite
  )
  select p.rang, p.nb_total, p.client_record_id, p.commercial_record_id, p.nom, p.bloc, nullif(btrim(cl.specialite), ''),
         p.montant_reference::numeric(12, 2), x.dernier, public.jour_paris(p_maintenant) - public.jour_paris(x.dernier),
         case when x.dernier is not null then 'appele' when cl.telephone_hache is not null then 'jamais' else 'sans_numero' end
    from p
    join public.airtable_clients cl on cl.record_id = p.client_record_id
    left join public.derniers_appels(p_maintenant) d on d.numero_hache = cl.telephone_hache
    cross join lateral (select greatest(cl.dernier_appel_aircall, d.dernier) as dernier) x
   order by p.rang;
end;
$$;

-- ---------------------------------------------------------------------------
-- C43 : où ça décroche
-- ---------------------------------------------------------------------------

-- Une ligne par personne (et une pour l'équipe) et par indicateur. Le repère compare les chiffres
-- AFFICHÉS (une décimale) à la ligne de l'équipe : « moins_bon » ou « meilleur » à partir de
-- seuil_ecart_net_pct, si la base atteint le minimum. Équipe seulement : les freelances ont leurs
-- chiffres, sans repère (C8).
--   valeur : le chiffre comparé (taux, part du portefeuille ou délai) ; base : ce sur quoi il porte ;
--   nb, montant : le volume affiché ; nb_detail : dont devis à relancer, dont clients jamais appelés,
--   ou désinscriptions ; motif : pourquoi il n'y a pas de repère ou de chiffre.
create function public.ou_ca_decroche(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (
  commercial_record_id text, nom text, bloc text, ligne text, indicateur text, valeur numeric(12, 1), valeur_equipe numeric(12, 1),
  base integer, nb integer, montant numeric(12, 2), nb_detail integer, repere text, motif text, detail_motif text, rang integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select public.jour_paris(p_maintenant) as aujourdhui, coalesce(p_jour, public.jour_paris(p_maintenant)) as jour
  ),
  s as (
    select public.reglage('seuil_ecart_net_pct') as ecart, public.reglage('min_contacts_ecart_net') as contacts,
           public.reglage('min_devis_ecart_net') as devis, make_interval(days => public.reglage('seuil_devis_jours')::int) as relance
  ),
  personnes (id, nom, bloc, ligne, ca_seulement, rang, cle) as (
    select o.commercial_record_id, o.nom, o.bloc, 'commercial', o.perimetre = 'equipe_ca_seulement', o.rang, o.commercial_record_id
      from public.ordre_personnes() o
    union all
    select null, null, 'equipe', 'total', false, 1001, 'equipe'
  ),
  indicateurs (indicateur, ordre, haut) as (
    values ('conversion', 1, true), ('signature', 2, true), ('delai_signature', 3, false), ('devis_en_attente', 4, false),
           ('ca_par_heure', 5, true), ('clients_a_reinscrire', 6, false), ('clients_non_appeles', 7, false),
           ('desinscriptions_montant', 8, false), ('desinscriptions_nombre', 9, false), ('jours_sans_vente', 10, null), ('variable_estime', 11, null)
  ),
  conv as materialized (
    select x.* from j cross join lateral public.conversion_appels(p_periode, j.jour, p_maintenant, p_du) x
  ),
  sig as materialized (
    select x.* from j cross join lateral public.signature_devis(p_periode, j.jour, j.aujourdhui, p_du) x
  ),
  att as (
    select p.cle, count(d.record_id)::int as nb, coalesce(sum(d.montant_final), 0) as montant,
           (count(*) filter (where p_maintenant - d.cree_le > s.relance))::int as a_relancer
      from personnes p cross join s
      left join public.devis_envoyes(p_maintenant) d
        on not d.archive and (d.commercial_record_id = p.id or (p.id is null and d.bloc = 'equipe'))
     group by p.cle
  ),
  rei as materialized (
    select x.* from j cross join lateral public.clients_a_reinscrire(j.aujourdhui) x
  ),
  app as materialized (
    select x.* from public.clients_non_appeles(p_maintenant) x
  ),
  des as materialized (
    select x.* from j cross join lateral public.taux_desinscription(p_periode, j.jour, j.aujourdhui, p_du) x
  ),
  mesures (indicateur, cle, valeur, base, minimum, nb, montant, nb_detail, provisoire, incomplet) as (
    select 'conversion', coalesce(c.commercial_record_id, c.bloc), c.taux_pct, c.nb_contacts, s.contacts, c.nb_convertis, null::numeric, null::int, false, false
      from conv c cross join s where c.disponible
    union all
    select 'signature', coalesce(g.commercial_record_id, g.bloc), g.taux_pct, g.nb_crees, s.devis, g.nb_signes, null, null, false, false
      from sig g cross join s
    union all
    select 'delai_signature', coalesce(g.commercial_record_id, g.bloc), g.delai_moyen_jours, g.nb_signes - g.nb_signes_sans_date, s.devis,
           g.nb_signes - g.nb_signes_sans_date, null, null, false, false
      from sig g cross join s
    union all
    select 'devis_en_attente', a.cle, public.pourcentage_1(a.a_relancer, a.nb), a.nb, s.devis, a.nb, a.montant, a.a_relancer, false, false
      from att a cross join s
    union all
    select 'clients_a_reinscrire', coalesce(r.commercial_record_id, r.bloc), public.pourcentage_1(r.nb_a_reinscrire, r.nb_clients), r.nb_clients, s.contacts,
           r.nb_a_reinscrire, r.montant_reference, null, false, false
      from rei r cross join s where r.disponible
    union all
    -- Un client jamais appelé n'a pas été appelé depuis 60 jours non plus : il compte. Un client
    -- sans numéro exploitable ne peut pas être vérifié : il sort de la part.
    select 'clients_non_appeles', coalesce(a.commercial_record_id, a.bloc),
           public.pourcentage_1(a.nb_non_appeles + a.nb_jamais_appeles, a.nb_clients - a.nb_numero_inexploitable),
           a.nb_clients - a.nb_numero_inexploitable, s.contacts, a.nb_non_appeles + a.nb_jamais_appeles, null, a.nb_jamais_appeles, false, not a.couverture_complete
      from app a cross join s where a.disponible
    union all
    select 'desinscriptions_montant', coalesce(d.commercial_record_id, d.bloc), d.taux_montant_pct, d.nb_inscriptions, s.contacts,
           null, d.montant_desinscrit, d.nb_desinscriptions, d.jours_recents > 0, false
      from des d cross join s
    union all
    select 'desinscriptions_nombre', coalesce(d.commercial_record_id, d.bloc), d.taux_nombre_pct, d.nb_inscriptions, s.contacts,
           d.nb_desinscriptions, null, d.nb_desinscriptions, d.jours_recents > 0, false
      from des d cross join s
    union all
    -- Absences et journées spéciales retirées (C27, C34), comme dans l'alerte.
    select 'jours_sans_vente', v.commercial_record_id, null, null, null, v.nb_jours, null, null, false, false
      from j cross join lateral public.jours_sans_vente(j.aujourdhui, true) v
    union all
    select 'variable_estime', coalesce(v.commercial_record_id, v.bloc_equipe), null, null, null, null, v.variable, null, false, false
      from j cross join lateral (select x.*, case when x.ligne = 'total' then 'equipe' end as bloc_equipe from public.variable_estime(j.jour, j.aujourdhui) x) v
  ),
  e as (
    select p.*, i.indicateur, i.ordre, i.haut, m.valeur, q.valeur as equipe, m.base, m.nb, m.montant, m.nb_detail,
           case when i.indicateur = 'ca_par_heure' then 'pas_encore_disponible'
                when i.indicateur = 'conversion' and p.ca_seulement then 'sans_objet'
                when i.haut is null then null
                when m.cle is null then 'indisponible'
                when m.incomplet then 'indisponible'
                when m.valeur is null then 'sans_donnee'
                when p.ligne = 'total' or p.bloc <> 'equipe' then null
                when m.provisoire then 'provisoire'
                when m.base < m.minimum then 'trop_peu' end as motif
      from personnes p
      cross join indicateurs i
      left join mesures m on m.indicateur = i.indicateur and m.cle = p.cle
      left join mesures q on q.indicateur = i.indicateur and q.cle = 'equipe'
  )
  select e.id, e.nom, e.bloc, e.ligne, e.indicateur, e.valeur::numeric(12, 1), e.equipe::numeric(12, 1), e.base, e.nb, e.montant::numeric(12, 2), e.nb_detail,
         case when e.motif is null and e.haut is not null and e.ligne = 'commercial' and e.bloc = 'equipe' and e.equipe > 0 then
           case when (case when e.haut then e.valeur * 100 <= e.equipe * (100 - s.ecart) else e.valeur * 100 >= e.equipe * (100 + s.ecart) end) then 'moins_bon'
                when (case when e.haut then e.valeur * 100 >= e.equipe * (100 + s.ecart) else e.valeur * 100 <= e.equipe * (100 - s.ecart) end) then 'meilleur' end end,
         e.motif,
         case when e.motif = 'indisponible' then
           case e.indicateur when 'conversion' then (select min(c.motif) from conv c)
                             when 'clients_a_reinscrire' then (select min(r.motif) from rei r)
                             when 'clients_non_appeles' then (select coalesce(min(a.motif), 'les appels enregistrés ne couvrent pas encore toute la durée') from app a) end end,
         e.rang, e.ordre
    from e cross join s
   order by e.rang, e.ordre;
$$;

-- ---------------------------------------------------------------------------
-- C47, C48 : période précédente et constat de la Vue détaillée
-- ---------------------------------------------------------------------------

-- Semaine et mois : la semaine ou le mois d'avant, en entier. 90 jours et dates libres : autant de
-- jours, juste avant.
create function public.bornes_periode_precedente(p_periode text, p_jour date, p_du date default null)
returns table (debut date, fin date)
  language sql immutable security invoker set search_path = ''
as $$
  select case p_periode when 'semaine' then b.debut - 7
                        when 'mois' then (b.debut - interval '1 month')::date
                        else b.debut - (b.fin - b.debut + 1) end, b.debut - 1
    from public.bornes_periode(p_periode, p_jour, p_du) b;
$$;

-- L'étape de l'équipe la plus éloignée de la période précédente, d'après les chiffres AFFICHÉS.
--   écart = de combien l'étape s'est dégradée, en part de la valeur d'avant (négatif : améliorée).
-- Étapes : appels vers ventes, signature des devis, délai de signature, désinscriptions en montant
-- (seulement quand plus aucun jour n'est provisoire). Une étape n'est comparée que si les deux
-- périodes sont couvertes et atteignent le minimum de C43. À écart égal : la dégradation, puis
-- l'ordre ci-dessus. Codes, le premier vrai gagne :
--   donnees_en_retard | sans_comparaison | stable (écart sous seuil_ecart_net_pct) |
--   etape_moins_bonne | etape_meilleure (avec la plus forte dégradation nette, s'il y en a une).
create function public.constat_vue_detaillee(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (code text, valeurs jsonb)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select public.jour_paris(p_maintenant) as aujourdhui, coalesce(p_jour, public.jour_paris(p_maintenant)) as jour
  ),
  b as (
    select j.*, a.debut, a.fin, v.debut as debut_avant, v.fin as fin_avant
      from j cross join lateral public.bornes_periode(p_periode, j.jour, p_du) a
      cross join lateral public.bornes_periode_precedente(p_periode, j.jour, p_du) v
  ),
  s as (
    select public.reglage('seuil_ecart_net_pct') as ecart, public.reglage('min_contacts_ecart_net') as contacts, public.reglage('min_devis_ecart_net') as devis
  ),
  f as (
    select bool_or(x.en_retard and (x.derniere_mise_a_jour is null or x.derniere_mise_a_jour < ((b.fin + 1)::timestamp at time zone 'Europe/Paris'))) as retard,
           coalesce(jsonb_agg(x.donnee order by x.donnee) filter (where x.en_retard), '[]'::jsonb) as sources, max(x.prochaine_mise_a_jour) as prochaine
      from b cross join lateral public.fraicheur_ecran(p_maintenant) x where x.donnee in ('appels', 'ventes')
  ),
  periodes (avant, debut, fin) as (
    select false, b.debut, b.fin from b union all select true, b.debut_avant, b.fin_avant from b
  ),
  conv as (
    select p.avant, c.* from periodes p cross join lateral public.conversion_appels('personnalisee', p.fin, p_maintenant, p.debut) c where c.disponible and c.bloc = 'equipe' and c.ligne = 'total'
  ),
  sig as (
    select p.avant, g.* from b cross join periodes p cross join lateral public.signature_devis('personnalisee', p.fin, b.aujourdhui, p.debut) g
     where g.bloc = 'equipe' and g.ligne = 'total' and p.debut >= (select min(public.jour_paris(d.cree_le)) from public.airtable_devis d)
  ),
  des as (
    select p.avant, d.* from b cross join periodes p cross join lateral public.taux_desinscription('personnalisee', p.fin, b.aujourdhui, p.debut) d
     where d.bloc = 'equipe' and d.ligne = 'total' and d.jours_recents = 0 and p.debut >= public.couverture_ca()
  ),
  mesures (etape, ordre, haut, avant, valeur, base, minimum) as (
    select 'conversion', 1, true, c.avant, c.taux_pct, c.nb_contacts, s.contacts from conv c cross join s
    union all
    select 'signature', 2, true, g.avant, g.taux_pct, g.nb_crees, s.devis from sig g cross join s
    union all
    select 'delai_signature', 3, false, g.avant, g.delai_moyen_jours, g.nb_signes - g.nb_signes_sans_date, s.devis from sig g cross join s
    union all
    select 'desinscriptions', 4, false, d.avant, d.taux_montant_pct, d.nb_inscriptions, s.contacts from des d cross join s
  ),
  etapes as (
    select m.etape, m.ordre, m.valeur as maintenant, a.valeur as avant,
           (case when m.haut then a.valeur - m.valeur else m.valeur - a.valeur end) * 100 / a.valeur as degradation
      from mesures m join mesures a on a.etape = m.etape and a.avant
     where not m.avant and m.base >= m.minimum and a.base >= a.minimum and m.valeur is not null and a.valeur > 0
  ),
  retenue as (
    select e.* from etapes e order by abs(e.degradation) desc, e.degradation desc, e.ordre limit 1
  ),
  pire as (
    select e.* from etapes e cross join s where e.degradation >= s.ecart order by e.degradation desc, e.ordre limit 1
  )
  select case when f.retard then 'donnees_en_retard'
              when r.etape is null then 'sans_comparaison'
              when abs(r.degradation) < s.ecart then 'stable'
              when r.degradation > 0 then 'etape_moins_bonne'
              else 'etape_meilleure' end,
         jsonb_build_object(
           'debut', b.debut, 'fin', b.fin, 'debut_avant', b.debut_avant, 'fin_avant', b.fin_avant, 'sources_en_retard', f.sources, 'prochaine_mise_a_jour', f.prochaine,
           'etape', case when r.etape is not null then jsonb_build_object('nom', r.etape, 'maintenant', r.maintenant, 'avant', r.avant) end,
           'moins_bonne', case when r.degradation < 0 and p.etape is not null then jsonb_build_object('nom', p.etape, 'maintenant', p.maintenant, 'avant', p.avant) end)
    from b cross join s cross join f left join retenue r on true left join pire p on true;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique ; le serveur lit.
-- ---------------------------------------------------------------------------

revoke all on function
  public.signature_devis(text, date, date, date),
  public.devis_par_anciennete(timestamptz),
  public.parts_par_dimension(text, text, date, date, date),
  public.derniers_appels(timestamptz),
  public.clients_a_reinscrire_page(timestamptz, text, integer, integer),
  public.ou_ca_decroche(text, date, timestamptz, date),
  public.bornes_periode_precedente(text, date, date),
  public.constat_vue_detaillee(text, date, timestamptz, date)
from public, anon, authenticated, service_role;

grant execute on function
  public.signature_devis(text, date, date, date),
  public.devis_par_anciennete(timestamptz),
  public.parts_par_dimension(text, text, date, date, date),
  public.derniers_appels(timestamptz),
  public.clients_a_reinscrire_page(timestamptz, text, integer, integer),
  public.ou_ca_decroche(text, date, timestamptz, date),
  public.bornes_periode_precedente(text, date, date),
  public.constat_vue_detaillee(text, date, timestamptz, date)
to service_role;
