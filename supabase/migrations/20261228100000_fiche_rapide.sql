-- Lot 9.3.2c : la fiche d'un commercial plus rapide. Mêmes règles, mêmes résultats.
--
-- Mesuré en production le 28/12/2026 sur 90 jours : 2,7 à 3,0 s. Causes : les appels étaient lus deux fois
-- (par la fiche, puis par la conversion), et le jour de Paris était calculé par une fonction appelée une
-- fois par appel (63 000 fois).
--
-- Deux fonctions changent : conversion_appels (lue par la fiche et par la Vue détaillée) et fiche_etapes
-- (lue par la fiche seule). Ni le brief ni les alertes ne les lisent. Aucun délai ni paramètre de la base
-- ne change. Gardé par tests/base/fiche-rapide.test.ts.

-- conversion_appels : même définition (C26). Nouveau, facultatif : les contacts joints déjà lus par
-- l'appelant (trois listes de même longueur). null : ils sont lus ici, comme avant.
drop function public.conversion_appels(text, date, timestamptz, date);

create function public.conversion_appels(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null,
  p_jours date[] default null, p_commerciaux text[] default null, p_numeros text[] default null)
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
  personnes as materialized (
    select cm.record_id, cm.hubspot_name, public.bloc_activite(cm.perimetre) as bloc
      from public.airtable_commerciaux cm
     where cm.statut = 'actif' and public.bloc_activite(cm.perimetre) in ('equipe', 'freelances')
  ),
  contacts as materialized (
    select cj.jour, cj.commercial_record_id, cj.bloc, cj.numero_hache, k.suivant
      from (
        select x.jour, x.commercial_record_id, x.bloc, x.numero_hache
          from public.contacts_joints(v_debut, coalesce(v_dernier, v_debut)) x where p_jours is null
        union all
        select u.jour, u.id, p.bloc, u.numero
          from unnest(p_jours, p_commerciaux, p_numeros) u(jour, id, numero) join personnes p on p.record_id = u.id where p_jours is not null
      ) cj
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

-- fiche_etapes : même définition (C52).
create or replace function public.fiche_etapes(p_commercial text, p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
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
  -- Tous les appels de la fiche, lus une seule fois. Jour : même règle que jour_paris, écrite ici pour
  -- ne pas appeler une fonction par appel.
  appels as materialized (
    select a.commercial_record_id as id, a.numero_hache, a.debut, (a.debut at time zone 'Europe/Paris')::date as jour,
           coalesce(a.duree_conversation > s.decroche, false) as decroche
      from b cross join s
      cross join lateral public.appels_sortants(b.debut_avant::timestamp at time zone 'Europe/Paris', (b.fin + 1)::timestamp at time zone 'Europe/Paris') a
     where a.doublon_de is null and a.commercial_record_id = any ((select array_agg(g.id) from gens g)::text[])
  ),
  par_jour as materialized (
    select a.id, a.jour, count(*) as n, count(*) filter (where a.decroche) as d, extract(epoch from (min(a.debut) at time zone 'Europe/Paris')::time) as premier
      from appels a group by a.id, a.jour
  ),
  -- Contacts joints (C26, comme contacts_joints), donnés au calcul de conversion pour qu'il ne relise pas les appels.
  joints as materialized (
    select coalesce(array_agg(x.jour), '{}') as jours, coalesce(array_agg(x.id), '{}') as commerciaux, coalesce(array_agg(x.numero_hache), '{}') as numeros
      from (select distinct a.jour, a.id, a.numero_hache from appels a where a.decroche and a.numero_hache is not null) x
  ),
  activite as materialized (
    select r.id, r.bloc, r.avant, count(*)::int as jours, coalesce(sum(p.n), 0) as n, avg(p.premier) as premier
      from retenus r left join par_jour p on p.id = r.id and p.jour = r.jour
     group by r.id, r.bloc, r.avant
  ),
  decroches as (
    select p.id, g.bloc, p.jour < b.debut as avant, sum(p.n)::int as n, sum(p.d)::int as d
      from b cross join par_jour p join gens g on g.id = p.id group by p.id, g.bloc, p.jour < b.debut
  ),
  conv as materialized (
    select p.avant, c.* from joints x cross join periodes p
      cross join lateral public.conversion_appels('personnalisee', p.fin, p_maintenant, p.debut, x.jours, x.commerciaux, x.numeros) c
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

revoke all on function public.conversion_appels(text, date, timestamptz, date, date[], text[], text[]) from public, anon, authenticated, service_role;
grant execute on function public.conversion_appels(text, date, timestamptz, date, date[], text[], text[]) to service_role;
