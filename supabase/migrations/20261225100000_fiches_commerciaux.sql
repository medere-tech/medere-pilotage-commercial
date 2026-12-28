-- Lot 9, tranche 9.3.2b : fiches des commerciaux. Règles : docs/cadrage.md, C52 à C55.
-- Trois fonctions NOUVELLES ; aucune fonction existante n'est modifiée, donc ni le brief ni les
-- alertes. Les chiffres viennent des fonctions déjà recettées ; rien de personnel sur un client (ADR-006).

-- ---------------------------------------------------------------------------
-- C52 : de l'appel à la vente, une personne sur une période, face à la période précédente (C47)
-- ---------------------------------------------------------------------------

-- Cinq étapes (ordre 1 à 5), puis l'heure moyenne du premier appel (ordre 6, en secondes, jamais comparée).
--   appels_par_jour : appels sortants dédoublonnés (C3) des jours retenus ÷ jours retenus (C38) ;
--                     équipe = moyenne simple des personnes ayant un jour retenu.
--   taux_decroche   : appels décrochés (C4) ÷ appels de la période.
--   conversion (C26), signature (C16), panier_moyen (C13).
-- equipe : null pour un freelance (C8). motif : pourquoi il n'y a pas de valeur.
--   non_suivi | indisponible | sans_donnee
-- ecart_net : baisse | hausse, seulement si les deux périodes atteignent le minimum de l'étape.
create function public.fiche_etapes(p_commercial text, p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (
  etape text, ordre integer, valeur numeric, avant numeric, equipe numeric, ecart_pct numeric(12, 1),
  base integer, nb integer, motif text, detail_motif text, ecart_net text, plus_forte_baisse boolean, part_sans_client_pct numeric(12, 1)
)
  language sql stable security invoker set search_path = ''
as $$
  with qui as materialized (
    select o.commercial_record_id as id, o.bloc, o.perimetre = 'equipe_ca_seulement' as ca_seulement
      from public.ordre_personnes() o where o.commercial_record_id = p_commercial
  ),
  b as materialized (
    select j.aujourdhui, a.debut, a.fin, v.debut as debut_avant, v.fin as fin_avant,
           public.debut_appels_complets() as appels_depuis, public.couverture_ca() as ventes_depuis,
           (select min(public.jour_paris(d.cree_le)) from public.airtable_devis d) as devis_depuis
      from (select public.jour_paris(p_maintenant) as aujourdhui, coalesce(p_jour, public.jour_paris(p_maintenant)) as jour) j
      cross join lateral public.bornes_periode(p_periode, j.jour, p_du) a
      cross join lateral public.bornes_periode_precedente(p_periode, j.jour, p_du) v
  ),
  s as materialized (
    select public.reglage('seuil_ecart_net_pct') as ecart, public.reglage('min_contacts_ecart_net')::int as contacts, public.reglage('min_devis_ecart_net')::int as devis,
           public.reglage('jours_min_moyenne_activite')::int as jours, public.reglage('seuil_decroche_secondes') as decroche
  ),
  periodes (avant, debut, fin) as (
    select false, b.debut, b.fin from b union all select true, b.debut_avant, b.fin_avant from b
  ),
  gens as materialized (
    select o.commercial_record_id as id, o.bloc from public.ordre_personnes() o where public.bloc_activite(o.perimetre) in ('equipe', 'freelances')
  ),
  -- Jours ouvrés terminés, journées spéciales retirées ; les absences sortent ensuite, personne par personne.
  jours as materialized (
    select o.jour, o.jour < b.debut as avant from b cross join lateral public.jours_ouvres_activite(b.debut_avant, least(b.fin, b.aujourdhui - 1)) o
  ),
  absents as materialized (
    select x.commercial_record_id as id, x.jour from b cross join lateral public.jours_absence(b.debut_avant, b.fin) x
  ),
  retenus as materialized (
    select g.id, g.bloc, j.jour, j.avant from gens g cross join jours j
     where not exists (select 1 from absents x where x.id = g.id and x.jour = j.jour)
  ),
  -- Lus une seule fois : joints directement aux personnes, ils étaient relus pour chacune.
  sortants as materialized (
    select a.commercial_record_id as id, a.debut, a.duree_conversation, a.doublon_de
      from b cross join lateral public.appels_sortants(b.debut_avant::timestamp at time zone 'Europe/Paris', (b.fin + 1)::timestamp at time zone 'Europe/Paris') a
  ),
  appels as materialized (
    select a.id, a.debut, public.jour_paris(a.debut) as jour, coalesce(a.duree_conversation > s.decroche, false) as decroche
      from s cross join sortants a
     where a.doublon_de is null and a.id in (select g.id from gens g)
  ),
  par_jour as materialized (
    select a.id, a.jour, count(*) as n, extract(epoch from (min(a.debut) at time zone 'Europe/Paris')::time) as premier from appels a group by a.id, a.jour
  ),
  activite as materialized (
    select r.id, r.bloc, r.avant, count(*)::int as jours, coalesce(sum(p.n), 0) as n, avg(p.premier) as premier
      from retenus r left join par_jour p on p.id = r.id and p.jour = r.jour
     group by r.id, r.bloc, r.avant
  ),
  decroches as (
    select a.id, g.bloc, a.jour < b.debut as avant, count(*)::int as n, (count(*) filter (where a.decroche))::int as d
      from b cross join appels a join gens g on g.id = a.id group by a.id, g.bloc, a.jour < b.debut
  ),
  conv as materialized (
    select p.avant, c.* from periodes p cross join lateral public.conversion_appels('personnalisee', p.fin, p_maintenant, p.debut) c
  ),
  sig as materialized (
    select p.avant, g.* from b cross join periodes p cross join lateral public.signature_devis('personnalisee', p.fin, b.aujourdhui, p.debut) g
     where p.debut >= b.devis_depuis or not p.avant
  ),
  ven as materialized (
    select p.avant, v.* from b cross join periodes p cross join lateral public.ventes_par_ligne(p.debut, p.fin, b.aujourdhui) v
     where p.debut >= b.ventes_depuis or not p.avant
  ),
  mesures (etape, cle, avant, valeur, base, nb, sans_client) as (
    select 'appels_par_jour', a.id, a.avant, floor(a.n * 10 / a.jours + 0.5) / 10, a.jours, a.n::int, null::numeric from activite a
    union all
    select 'appels_par_jour', 'equipe', a.avant, floor(avg(a.n / a.jours) * 10 + 0.5) / 10, count(*)::int, null, null from activite a where a.bloc = 'equipe' group by a.avant
    union all
    select 'taux_decroche', d.id, d.avant, public.pourcentage_1(d.d, d.n), d.n, d.d, null from decroches d
    union all
    select 'taux_decroche', 'equipe', d.avant, public.pourcentage_1(sum(d.d), sum(d.n)), sum(d.n)::int, sum(d.d)::int, null from decroches d where d.bloc = 'equipe' group by d.avant
    union all
    select 'conversion', coalesce(c.commercial_record_id, c.bloc), c.avant, c.taux_pct, c.nb_contacts, c.nb_convertis, c.part_sans_client_pct from conv c where c.disponible
    union all
    select 'signature', coalesce(g.commercial_record_id, g.bloc), g.avant, g.taux_pct, g.nb_crees, g.nb_signes, null from sig g
    union all
    select 'panier_moyen', coalesce(v.commercial_record_id, v.bloc), v.avant, v.panier_moyen, v.nb_ventes, v.nb_ventes, null from ven v
    union all
    select 'premier_appel', a.id, a.avant, floor(a.premier + 0.5), a.jours, null, null from activite a where a.premier is not null
    union all
    select 'premier_appel', 'equipe', a.avant, floor(avg(a.premier) + 0.5), count(*)::int, null, null from activite a where a.bloc = 'equipe' and a.premier is not null group by a.avant
  ),
  etapes (etape, ordre, d_appels, minimum) as (
    select x.etape, x.ordre, x.d_appels, x.minimum
      from s cross join lateral (values ('appels_par_jour', 1, true, s.jours), ('taux_decroche', 2, true, s.contacts), ('conversion', 3, true, s.contacts),
                                        ('signature', 4, false, s.devis), ('panier_moyen', 5, false, s.devis), ('premier_appel', 6, true, s.jours)) x(etape, ordre, d_appels, minimum)
  ),
  e as (
    select t.etape, t.ordre, t.minimum, q.ca_seulement and t.d_appels as non_suivi,
           t.d_appels and (b.appels_depuis is null or b.debut < b.appels_depuis) as incomplet,
           case when not t.d_appels or b.debut >= b.appels_depuis then m.valeur end as valeur,
           case when t.ordre < 6 and (not t.d_appels or b.debut_avant >= b.appels_depuis) then a.valeur end as avant,
           case when q.bloc = 'equipe' and (not t.d_appels or b.debut >= b.appels_depuis) then x.valeur end as equipe,
           coalesce(m.base, 0) as base, coalesce(a.base, 0) as base_avant, m.nb, m.sans_client
      from qui q cross join b cross join etapes t
      left join mesures m on m.etape = t.etape and m.cle = q.id and not m.avant
      left join mesures a on a.etape = t.etape and a.cle = q.id and a.avant
      left join mesures x on x.etape = t.etape and x.cle = 'equipe' and not x.avant
  ),
  n as (
    select e.*, case when e.valeur is not null and e.avant > 0 and e.base >= e.minimum and e.base_avant >= e.minimum then
             case when e.valeur * 100 <= e.avant * (100 - s.ecart) then 'baisse' when e.valeur * 100 >= e.avant * (100 + s.ecart) then 'hausse' end end as net
      from e cross join s
  )
  select n.etape, n.ordre, n.valeur, case when not n.non_suivi then n.avant end, case when not n.non_suivi then n.equipe end,
         case when n.avant > 0 then (floor((n.valeur - n.avant) * 1000 / n.avant + 0.5) / 10)::numeric(12, 1) end,
         n.base, n.nb,
         case when n.non_suivi then 'non_suivi' when n.valeur is not null then null
              when n.incomplet or (n.etape = 'conversion' and exists (select 1 from conv c where not c.avant and not c.disponible)) then 'indisponible'
              else 'sans_donnee' end,
         case when n.etape = 'conversion' and not n.non_suivi then (select min(c.motif) from conv c where not c.avant and not c.disponible) end,
         n.net,
         coalesce(n.net = 'baisse' and n.ordre = (select m.ordre from n m where m.net = 'baisse' order by m.valeur / m.avant, m.ordre limit 1), false),
         n.sans_client::numeric(12, 1)
    from n order by n.ordre;
$$;

-- ---------------------------------------------------------------------------
-- C53 et C54 : la fiche. Une ligne : les étapes, le constat et les sujets d'entretien, tirés des mêmes chiffres.
-- ---------------------------------------------------------------------------

-- constat, premier cas vrai : donnees_en_retard | en_conge | ca_seulement | sans_comparaison | baisse | hausse | stable
-- sujets (3 au plus), dans l'ordre : conge, serie_sans_vente, premier_appel_tardif, baisse (la plus forte),
--   devis_a_relancer, baisse (la deuxième), mois_en_retard, clients_a_reinscrire, hausse.
-- Un sujet dont la source est en retard est tu. Personne inconnue ou partie : aucune ligne.
create function public.fiche_commercial(p_commercial text, p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (etapes jsonb, constat jsonb, sujets jsonb)
  language sql stable security invoker set search_path = ''
as $$
  with qui as materialized (
    select o.commercial_record_id as id, o.bloc, o.perimetre = 'equipe_ca_seulement' as ca_seulement
      from public.ordre_personnes() o where o.commercial_record_id = p_commercial
  ),
  b as materialized (
    select j.aujourdhui, a.debut, a.fin, v.debut as debut_avant, v.fin as fin_avant
      from (select public.jour_paris(p_maintenant) as aujourdhui, coalesce(p_jour, public.jour_paris(p_maintenant)) as jour) j
      cross join lateral public.bornes_periode(p_periode, j.jour, p_du) a
      cross join lateral public.bornes_periode_precedente(p_periode, j.jour, p_du) v
  ),
  e as materialized (
    select x.* from public.fiche_etapes(p_commercial, p_periode, p_jour, p_maintenant, p_du) x
  ),
  net as materialized (
    select e.*, (row_number() over (partition by e.ecart_net order by case when e.ecart_net = 'baisse' then e.valeur / e.avant else -e.valeur / e.avant end, e.ordre))::int as place,
           jsonb_build_object('nom', e.etape, 'maintenant', e.valeur, 'avant', e.avant, 'equipe', e.equipe) as chiffres
      from e where e.ecart_net is not null
  ),
  f as materialized (
    -- retard : ces données n'étaient pas complètes à la fin de la période (comme C48).
    select coalesce(bool_or(x.en_retard and (x.derniere_mise_a_jour is null or x.derniere_mise_a_jour < ((b.fin + 1)::timestamp at time zone 'Europe/Paris'))), false) as retard,
           coalesce(bool_or(x.en_retard) filter (where x.donnee = 'ventes'), false) as ventes_en_retard,
           coalesce(jsonb_agg(x.donnee order by x.donnee) filter (where x.en_retard), '[]'::jsonb) as sources, max(x.prochaine_mise_a_jour) as prochaine
      from qui q cross join b cross join lateral public.fraicheur_ecran(p_maintenant) x
     where x.donnee = 'ventes' or (x.donnee = 'appels' and not q.ca_seulement)
  ),
  conge as (
    select ab.au, public.jour_ouvre_suivant(ab.au) as retour
      from qui q cross join b join public.absences ab on ab.commercial_record_id = q.id and b.aujourdhui between ab.du and ab.au
     where b.aujourdhui between b.debut and b.fin
  ),
  mois as materialized (
    select m.* from qui q cross join b cross join lateral public.avancement_par_personne('mois', b.aujourdhui, b.aujourdhui) m where m.commercial_record_id = q.id
  ),
  faits (place, code, valeurs) as (
    select 1, 'conge', jsonb_build_object('au', c.au, 'retour', c.retour) from conge c
    union all
    select 2, 'serie_sans_vente', jsonb_build_object('nb_jours', v.nb_jours, 'derniere_vente', v.derniere_vente)
      from qui q cross join b cross join f cross join lateral public.jours_sans_vente(b.aujourdhui, true) v
     where not f.ventes_en_retard and q.bloc = 'equipe' and v.commercial_record_id = q.id and v.nb_jours >= public.reglage('jours_sans_vente')
       and not exists (select 1 from public.ventes_attribuees(b.aujourdhui, b.aujourdhui, b.aujourdhui) t where t.vente and t.commercial_record_id = q.id)
    union all
    select 3, 'premier_appel_tardif', jsonb_build_object('secondes', e.valeur, 'equipe', e.equipe)
      from qui q cross join f join e on e.etape = 'premier_appel'
     where not f.retard and q.bloc = 'equipe'
       and e.valeur > floor(public.reglage('heure_limite_premier_appel') / 100) * 3600 + (public.reglage('heure_limite_premier_appel')::int % 100) * 60
    union all
    select case when n.place = 1 then 4 else 6 end, 'baisse', n.chiffres from f join net n on n.ecart_net = 'baisse' and n.place <= 2 where not f.retard
    union all
    select 5, 'devis_a_relancer', jsonb_build_object('nb', d.nb, 'montant', d.montant, 'seuil_jours', d.seuil, 'anciennete_max_jours', d.age)
      from f cross join lateral (
        select count(*)::int as nb, sum(x.montant_final)::numeric(12, 2) as montant, max(x.anciennete) as age, public.reglage('seuil_devis_jours')::int as seuil
          from public.devis_envoyes(p_maintenant) x
         where not x.archive and x.commercial_record_id = p_commercial and p_maintenant - x.cree_le > make_interval(days => public.reglage('seuil_devis_jours')::int)
      ) d
     where not f.ventes_en_retard and d.nb > 0
    union all
    select 7, 'mois_en_retard', jsonb_build_object('reste', m.reste_a_faire, 'par_jour', m.manque_par_jour)
      from f cross join mois m where not f.ventes_en_retard and m.statut in ('un_peu_en_retard', 'decroche')
    union all
    select 8, 'clients_a_reinscrire', jsonb_build_object('nb', c.nb_a_reinscrire, 'montant', c.montant_reference, 'annee', c.annee_reference)
      from b cross join f cross join lateral public.clients_a_reinscrire(b.aujourdhui) c
     where not f.ventes_en_retard and c.disponible and c.commercial_record_id = p_commercial and c.nb_a_reinscrire > 0
    union all
    select 9, 'hausse', n.chiffres from f join net n on n.ecart_net = 'hausse' and n.place = 1 where not f.retard
  )
  select (select jsonb_agg(to_jsonb(e) order by e.ordre) from e),
         jsonb_build_object(
           'code', case when f.retard then 'donnees_en_retard'
                        when exists (select 1 from conge) then 'en_conge'
                        when q.ca_seulement then 'ca_seulement'
                        when not exists (select 1 from e where e.ordre <= 5 and e.ecart_pct is not null) then 'sans_comparaison'
                        when exists (select 1 from net n where n.ecart_net = 'baisse') then 'baisse'
                        when exists (select 1 from net n where n.ecart_net = 'hausse') then 'hausse'
                        else 'stable' end,
           'valeurs', jsonb_build_object(
             'debut', b.debut, 'fin', b.fin, 'debut_avant', b.debut_avant, 'fin_avant', b.fin_avant, 'sources_en_retard', f.sources, 'prochaine_mise_a_jour', f.prochaine,
             'conge_jusquau', (select c.au from conge c), 'retour', (select c.retour from conge c),
             'statut_mois', (select m.statut from mois m),
             'premiere', (select n.etape from net n where n.ecart_net = 'baisse' and n.place = 1), 'seconde', (select n.etape from net n where n.ecart_net = 'baisse' and n.place = 2),
             'meilleure', (select n.etape from net n where n.ecart_net = 'hausse' and n.place = 1),
             'partout', (select bool_and(e.ecart_pct > 0) and count(*) = 5 from e where e.ordre <= 5))),
         coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'valeurs', x.valeurs) order by x.place) from (select * from faits order by place limit 3) x), '[]'::jsonb)
    from qui q cross join b cross join f;
$$;

-- ---------------------------------------------------------------------------
-- C55 : devis à relancer d'une personne, page par page, dans l'ordre de devis_en_attente_liste
-- ---------------------------------------------------------------------------

-- nb_total et montant_total : tous ses devis à relancer. tres_ancien : plus de 30 jours (C44).
-- Page au-delà de la fin : aucune ligne.
create function public.devis_a_relancer_page(p_commercial text, p_maintenant timestamptz default now(), p_limite integer default 20, p_decalage integer default 0)
returns table (
  rang integer, nb_total integer, montant_total numeric(12, 2), devis_record_id text, montant numeric(12, 2), cree_le timestamptz, anciennete_jours integer, tres_ancien boolean
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_limite is null or p_limite not between 1 and 200 or p_decalage is null or p_decalage < 0 then
    raise exception 'devis_a_relancer_page : page invalide (limite %, décalage %) ; attendu : limite de 1 à 200, décalage positif ou nul', p_limite, p_decalage;
  end if;
  return query
  with d as (
    select (row_number() over (order by e.cree_le, e.record_id))::int as rang, (count(*) over ())::int as nb_total,
           (coalesce(sum(e.montant_final) over (), 0))::numeric(12, 2) as montant_total, e.*
      from public.devis_envoyes(p_maintenant) e
     where not e.archive and e.commercial_record_id = p_commercial
       and p_maintenant - e.cree_le > make_interval(days => public.reglage('seuil_devis_jours')::int)
  )
  select d.rang, d.nb_total, d.montant_total, d.record_id, d.montant_final::numeric(12, 2), d.cree_le, d.anciennete, p_maintenant - d.cree_le > interval '30 days'
    from d where d.rang > p_decalage and d.rang <= p_decalage + p_limite
   order by d.rang;
end;
$$;

revoke all on function
  public.fiche_etapes(text, text, date, timestamptz, date),
  public.fiche_commercial(text, text, date, timestamptz, date),
  public.devis_a_relancer_page(text, timestamptz, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.fiche_etapes(text, text, date, timestamptz, date),
  public.fiche_commercial(text, text, date, timestamptz, date),
  public.devis_a_relancer_page(text, timestamptz, integer, integer)
to service_role;
