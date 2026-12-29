-- Lot 9.7a : la fiche d'un commercial ne lit que ce qu'elle affiche, sans changer un chiffre.
--
-- Constat en production (28 et 29/12/2026) : les lectures de la fiche se ralentissaient jusqu'à la limite
-- de 8 secondes. Mesuré : deux fiches ouvertes ensemble suffisent, même une lecture à la fois, parce que
-- la base a peu de processeur. Il fallait donc moins de calcul, pas seulement moins de lectures ensemble.
--
--  1. Cinq lectures ciblées, sur une seule personne ou sans travail répété, égales aux fonctions du
--     brief : celles-ci ne sont pas modifiées (demande de Déthié), d'où deux écritures du même calcul,
--     comparées ligne à ligne par tests/base/fiche-ciblee.test.ts.
--  2. fiche_etapes : l'équipe n'est lue que sur la période affichée, la période d'avant pour la personne.
--  3. fiche_commercial rend aussi (« suivi ») le mois, les jours sans vente et le total des clients à
--     réinscrire, qu'elle calculait déjà et que la page relisait à part.
--  4. fiche_detail : les chiffres du « détail » pour une personne, à la place d'ou_ca_decroche. Aucune règle
--     nouvelle : chaque chiffre vient de la fonction qui le définit (C16, C22, C23, C33, C43).
--  5. historique_hebdo, clients_non_appeles, clients_a_reinscrire_page : une personne peut être lue seule.
--     Sans personne demandée, mêmes lignes qu'avant.
--
-- Aucune fonction lue par le brief ni par les alertes ne change (même test).

drop function public.historique_hebdo(date);
drop function public.clients_non_appeles(timestamptz);
drop function public.fiche_commercial(text, text, date, timestamptz, date);

-- ---------------------------------------------------------------------------
-- Lectures ciblées, égales aux fonctions du brief qu'elles remplacent ici (comparées par les tests).
-- ---------------------------------------------------------------------------

-- Ventes attribuées : mêmes lignes que ca_attribue et ventes_attribuees. Chaque nom de vendeur est
-- normalisé une fois, pas une fois par vente.
create function public.ca_attribue_rapide(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, date_ca date, montant_final numeric, commercial_record_id text, bloc text, vente boolean)
  language sql stable security invoker set search_path = ''
as $$
  with t as materialized (
    select tr.record_id, tr.date_ca, tr.montant_final, coalesce(tr.deal_closer, '') as vendeur, tr.type
      from public.airtable_transactions tr where tr.date_ca between p_debut and p_fin
  ),
  noms as materialized (
    select d.vendeur, public.normaliser_nom(d.vendeur) as cle from (select distinct t.vendeur from t) d
  ),
  gens as materialized (
    select n.vendeur, n.cle, r.record_id, r.bloc from noms n left join public.commerciaux_rattachables() r on r.cle = n.cle
  )
  select t.record_id, t.date_ca, t.montant_final, g.record_id,
         case when g.record_id is not null then g.bloc
              when g.cle is null and t.date_ca = p_aujourdhui then 'en_attente'
              else 'non_attribue' end,
         (t.type in ('inscription', 'devis') and coalesce(t.montant_final, 0) > 0)
    from t join gens g on g.vendeur = t.vendeur;
$$;

-- Appels sortants sans doublon, règle d'appels_sortants (C6, C25) : la période (p_debut à p_fin) pour
-- p_gens, la période d'avant (p_debut_avant à la veille de p_debut) pour p_commercial seulement. Deux
-- appels en double ont la même personne : filtrer avant de les chercher ne change rien. Le tri commence
-- par la minute, sans les règles d'ordre alphabétique : l'ordre des groupes ne compte pas, sa durée si.
create function public.appels_fiche(p_commercial text, p_gens text[], p_debut_avant date, p_debut date, p_fin date)
returns table (commercial_record_id text, numero_hache text, debut timestamptz, duree_conversation numeric(10, 3))
  language sql stable security invoker set search_path = ''
as $$
  with b as materialized (
    select p_debut_avant::timestamp at time zone 'Europe/Paris' as d0, p_debut::timestamp at time zone 'Europe/Paris' as d1,
           (p_fin + 1)::timestamp at time zone 'Europe/Paris' as d2, public.bascule_aircall() as bascule
  ),
  gens as materialized (
    select g.id from unnest(p_gens) g(id) union select p_commercial
  ),
  par_email as materialized (
    select e.email, e.record_id from public.commerciaux_par_email() e join gens g on g.id = e.record_id
  ),
  aircall as materialized (
    select ua.aircall_user_id as cle, e.record_id from public.aircall_utilisateurs ua join par_email e on e.email = public.normaliser_email(ua.email)
  ),
  flunter as materialized (
    select u.uuid as cle, e.record_id from public.flunter_utilisateurs u join par_email e on e.email = public.normaliser_email(u.email)
  ),
  bruts as (
    select k.record_id, a.numero_hache, a.started_at as debut,
           (case when a.answered_at is not null and a.ended_at is not null then greatest(extract(epoch from (a.ended_at - a.answered_at)), 0) else 0 end)::numeric(10, 3) as duree,
           1 as priorite, a.call_id as id_source
      from b cross join public.aircall_calls a join aircall k on k.cle = a.aircall_user_id
     where a.direction = 'outbound' and a.started_at >= b.d0 and a.started_at < b.d2 and (a.started_at >= b.d1 or k.record_id = p_commercial)
    union all
    select ph.record_id, h.numero_hache, h.started_at, (coalesce(h.duree_ms, 0) / 1000.0)::numeric(10, 3), 1, h.hubspot_call_id
      from b cross join public.hubspot_aircall_calls h
      join public.commerciaux_par_hubspot() ph on ph.hubspot_id = nullif(btrim(h.hubspot_owner_id), '')
      join gens g on g.id = ph.record_id
     where upper(h.direction) = 'OUTBOUND' and h.started_at >= b.d0 and h.started_at < b.d2 and (b.bascule is null or h.started_at < b.bascule)
       and (h.started_at >= b.d1 or ph.record_id = p_commercial)
    union all
    select k.record_id, f.numero_hache, f.debut, f.duree_secondes::numeric(10, 3), 2, f.uuid
      from b cross join public.flunter_calls f join flunter k on k.cle = f.flunter_user_uuid
     where not f.est_entrant and f.debut >= b.d0 and f.debut < b.d2 and (f.debut >= b.d1 or k.record_id = p_commercial)
  ),
  classes as (
    select r.*, row_number() over (partition by date_trunc('minute', r.debut at time zone 'Europe/Paris'), r.record_id collate "C", r.numero_hache collate "C"
                                       order by r.priorite, r.debut, r.id_source) as place
      from bruts r
  )
  select c.record_id, c.numero_hache, c.debut, c.duree from classes c where c.numero_hache is null or c.place = 1;
$$;

-- Clients de référence d'une seule personne : mêmes lignes que clients_reference (C23). Ses clients
-- sont trouvés d'abord, leurs inscriptions ensuite.
create function public.clients_reference_de(p_commercial text, p_aujourdhui date)
returns table (client_record_id text, montant_reference numeric, commercial_record_id text, nom text, bloc text, reinscrit boolean)
  language sql stable security invoker set search_path = ''
as $$
  with elle as materialized (
    select r.record_id, r.cle, r.nom, r.bloc from public.commerciaux_rattachables() r
     where r.record_id = p_commercial and exists (select 1 from public.regle_reinscription rr where rr.etat = 'ok')
  ),
  noms as materialized (
    select d.proprietaire from (select distinct c.proprietaire_contact as proprietaire from public.airtable_clients c) d
      join elle on elle.cle = public.normaliser_nom(d.proprietaire)
  ),
  siens as materialized (
    select c.record_id from public.airtable_clients c where c.proprietaire_contact in (select n.proprietaire from noms n)
  ),
  annee as (
    select extract(year from p_aujourdhui)::int as n
  ),
  i as materialized (
    select x.client_record_id, x.frais, x.desinscrite, extract(year from x.date_inscription)::int as an
      from siens s join public.airtable_inscriptions x on x.client_record_id = s.record_id
  )
  select i.client_record_id, sum(i.frais) filter (where i.an = a.n - 1), e.record_id, e.nom, e.bloc, coalesce(bool_or(i.desinscrite = false and i.an = a.n), false)
    from i cross join annee a cross join elle e
   group by i.client_record_id, e.record_id, e.nom, e.bloc
  having sum(i.frais) filter (where i.an = a.n - 1) > 0;
$$;

-- Jours ouvrés sans vente d'une seule personne, absences et journées spéciales retirées : même ligne
-- que jours_sans_vente(p_aujourdhui, true) (C27, C34). Aucune ligne si son nom n'est pas rattachable.
create function public.jours_sans_vente_de(p_commercial text, p_aujourdhui date)
returns table (derniere_vente date, nb_jours integer)
  language sql stable security invoker set search_path = ''
as $$
  with v as materialized (
    select max(d.date_ca) as derniere
      from (select distinct x.date_ca from public.ca_attribue_rapide(p_aujourdhui - 400, p_aujourdhui - 1, p_aujourdhui) x where x.vente and x.commercial_record_id = p_commercial) d
     where public.est_jour_ouvre(d.date_ca) and not exists (select 1 from public.journees_speciales s where s.jour = d.date_ca)
  )
  select v.derniere,
         (select count(*) from public.jours_ouvres_activite(coalesce(v.derniere + 1, p_aujourdhui - 400), p_aujourdhui - 1) o
           where not exists (select 1 from public.absences a where a.commercial_record_id = p_commercial and o.jour between a.du and a.au))::int
    from v
   where exists (select 1 from public.commerciaux_rattachables() r where r.record_id = p_commercial);
$$;

-- Le mois d'une seule personne : mêmes valeurs que sa ligne d'avancement_par_personne('mois') (C36 à C39),
-- sans calculer le mois de toute l'équipe ni les projections, que la fiche n'affiche pas.
create function public.mois_commercial(p_commercial text, p_jour date default null, p_aujourdhui date default null)
returns table (
  ca numeric(12, 2), objectif numeric(12, 2), atteint_pct numeric(12, 1), reste_a_faire numeric(12, 2), manque_par_jour numeric(12, 2),
  repere_pct numeric(12, 1), statut text, conge_jusquau date
)
  language sql stable security invoker set search_path = ''
as $$
  with b as materialized (
    select m.debut, (m.debut + interval '1 month')::date - 1 as fin, m.auj
      from (select date_trunc('month', coalesce(p_jour, x.auj)::timestamp)::date as debut, x.auj from (select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj) x) m
  ),
  j as materialized (
    select count(*)::int as total, (count(*) filter (where o.jour < b.auj))::int as termines, (count(*) filter (where o.jour > b.auj))::int as apres
      from b cross join lateral public.jours_ouvres(b.debut, b.fin) o
  ),
  absents as (
    select count(*)::int as termines from b cross join lateral public.jours_absence(b.debut, least(b.fin, b.auj - 1)) x
     where x.commercial_record_id = p_commercial and public.est_jour_ouvre(x.jour)
  ),
  c as (
    select coalesce(sum(v.montant_final), 0)::numeric(12, 2) as ca
      from b cross join lateral public.ca_attribue_rapide(b.debut, b.fin, b.auj) v where v.commercial_record_id = p_commercial
  ),
  o as (
    select (select x.objectif from b cross join lateral public.objectifs_periode(b.debut, b.fin) x where x.commercial_record_id = p_commercial) as but
  )
  select c.ca, o.but, public.pourcentage_1(c.ca, o.but), case when o.but is not null then greatest(o.but - c.ca, 0) end::numeric(12, 2),
         case when j.apres > 0 and o.but > c.ca then (floor((o.but - c.ca) * 100 / j.apres + 0.5) / 100)::numeric(12, 2) end,
         public.pourcentage_1(j.termines, j.total),
         case when j.termines > 0 and absents.termines >= j.termines then null
              else public.statut_objectif(c.ca, o.but, j.termines, j.termines, j.total, b.fin < b.auj) end,
         (select a.au from public.absences a where a.commercial_record_id = p_commercial and b.auj between a.du and a.au and b.auj between b.debut and b.fin)
    from b cross join j cross join absents cross join c cross join o
   where exists (select 1 from public.ordre_personnes() p where p.commercial_record_id = p_commercial);
$$;

-- ---------------------------------------------------------------------------
-- Fonctions des écrans, sans changement de résultat.
-- ---------------------------------------------------------------------------

create or replace function public.client_de_transaction(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, commercial_record_id text, bloc text, montant numeric, client_record_id text, type_client text)
  language sql stable security invoker set search_path = ''
as $$
  select a.record_id, a.commercial_record_id, a.bloc, coalesce(a.montant_final, 0), cl.record_id, cl.type_client_2026
    from public.ca_attribue_rapide(p_debut, p_fin, p_aujourdhui) a
    join public.airtable_transactions tr on tr.record_id = a.record_id
    left join public.airtable_desinscriptions d on tr.type = 'desinscription' and d.record_id = tr.desinscription_record_id
    left join public.airtable_inscriptions i
           on i.record_id = case tr.type when 'inscription' then tr.inscription_record_id
                                         when 'desinscription' then d.inscription_record_id end
    left join public.airtable_clients cl on cl.record_id = i.client_record_id;
$$;

create or replace function public.conversion_appels(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null,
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
      from public.ca_attribue_rapide(v_debut, v_dernieres_ventes, v_aujourdhui) va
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

create or replace function public.taux_desinscription(p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  periode text, debut date, fin date, mure boolean, mure_le date,
  jours_periode integer, jours_recents integer, delai_jours integer,
  bloc text, ligne text, commercial_record_id text, nom text,
  montant_inscrit numeric(12, 2), montant_desinscrit numeric(12, 2), taux_montant_pct numeric(12, 1),
  nb_inscriptions integer, nb_desinscriptions integer, taux_nombre_pct numeric(12, 1), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  bornes as (
    select bp.debut, bp.fin, p.aujourdhui, public.reglage('delai_maturite_desinscriptions_jours')::int as delai
      from p cross join lateral public.bornes_periode(p_periode, coalesce(p_jour, p.aujourdhui), p_du) bp
  ),
  b as (
    -- Jours récents : un suffixe des jours commencés (jour + délai > aujourd'hui).
    select bo.*,
           greatest(least(bo.fin, bo.aujourdhui) - bo.debut + 1, 0) as nb_jours,
           greatest(least(bo.fin, bo.aujourdhui) - greatest(bo.debut, bo.aujourdhui - bo.delai + 1) + 1, 0) as nb_recents
      from bornes bo
  ),
  t as (
    select a.commercial_record_id, a.bloc, tr.type, coalesce(a.montant_final, 0) as montant
      from b
      cross join lateral public.ca_attribue_rapide(b.debut, b.fin, b.aujourdhui) a
      join public.airtable_transactions tr on tr.record_id = a.record_id
     where tr.type in ('inscription', 'desinscription')
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30), ('en_attente', 40)
  ),
  lignes as (
    select pa.bloc, 'commercial'::text as ligne, pa.record_id, pa.nom, bl.ordre,
           coalesce(sum(t.montant) filter (where t.type = 'inscription'), 0) as inscrit,
           -coalesce(sum(t.montant) filter (where t.type = 'desinscription'), 0) as desinscrit,
           (count(*) filter (where t.type = 'inscription'))::int as n_ins,
           (count(*) filter (where t.type = 'desinscription'))::int as n_des
      from public.personnes_affichees() pa
      join blocs bl on bl.bloc = pa.bloc
      left join t on t.commercial_record_id = pa.record_id
     group by pa.bloc, pa.record_id, pa.nom, bl.ordre
    union all
    select bl.bloc, 'total', null, null, bl.ordre + 5,
           coalesce(sum(t.montant) filter (where t.type = 'inscription'), 0),
           -coalesce(sum(t.montant) filter (where t.type = 'desinscription'), 0),
           (count(*) filter (where t.type = 'inscription'))::int,
           (count(*) filter (where t.type = 'desinscription'))::int
      from blocs bl
      left join t on t.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null, 90,
           coalesce(sum(t.montant) filter (where t.type = 'inscription'), 0),
           -coalesce(sum(t.montant) filter (where t.type = 'desinscription'), 0),
           (count(*) filter (where t.type = 'inscription'))::int,
           (count(*) filter (where t.type = 'desinscription'))::int
      from t
  )
  select p_periode, b.debut, b.fin, b.aujourdhui >= b.fin + b.delai, b.fin + b.delai,
         b.nb_jours, b.nb_recents, b.delai,
         l.bloc, l.ligne, l.record_id, l.nom,
         l.inscrit::numeric(12, 2), l.desinscrit::numeric(12, 2), public.pourcentage_1(l.desinscrit, l.inscrit),
         l.n_ins, l.n_des, public.pourcentage_1(l.n_des, l.n_ins), l.ordre
    from lignes l cross join b
   order by l.ordre, l.nom;
$$;

create function public.historique_hebdo(p_aujourdhui date default null, p_commercial text default null)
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
  -- Lue une seule fois : la demander à chaque ligne prenait presque tout le temps de cette lecture.
  couv as materialized (
    select public.couverture_ca() as jour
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
           coalesce(s.lundi >= couv.jour, false) as disponible,
           public.lundi_semaine_n1(s.lundi) as lundi_n1, couv.jour as couverture
      from s cross join couv
  ),
  sem2 as (
    select sem.*,
           case when sem.lundi_n1 is null then 'semaine_absente_n1'
                when not coalesce(sem.lundi_n1 >= sem.couverture, false) then 'reference_non_couverte' end as motif_n1
      from sem
  ),
  bornes as (
    select min(x.lundi) as d, max(x.lundi) + 6 as f, min(x.lundi_n1) as dn, max(x.lundi_n1) + 6 as fn, min(x.auj) as auj from sem2 x
  ),
  v as (
    select date_trunc('week', a.date_ca::timestamp)::date as lundi, a.bloc, a.commercial_record_id, a.montant_final
      from bornes cross join lateral public.ca_attribue_rapide(bornes.d, bornes.f, bornes.auj) a
  ),
  vn as (
    select date_trunc('week', a.date_ca::timestamp)::date as lundi, a.bloc, a.commercial_record_id, a.montant_final
      from bornes cross join lateral public.ca_attribue_rapide(bornes.dn, bornes.fn, bornes.auj) a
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
     where c.statut = 'actif' and (p_commercial is null or c.record_id = p_commercial)
    union all
    select bl.bloc, 'total', null, null, bl.ordre + 5 from blocs bl where p_commercial is null
  )
  select w.lundi, w.semaine_iso, w.annee_iso, w.en_cours, w.disponible, w.lundi_n1, w.motif_n1 is null, w.motif_n1,
         k.bloc, k.ligne, k.record_id, k.nom,
         case when w.disponible then coalesce(case when k.ligne = 'commercial' then ac.s else ab.s end, 0)::numeric(12, 2) end,
         case when w.motif_n1 is null then coalesce(case when k.ligne = 'commercial' then acn.s else abn.s end, 0)::numeric(12, 2) end,
         k.ordre,
         w.couverture
    from sem2 w
    cross join cles k
    left join agg_c ac on k.ligne = 'commercial' and ac.lundi = w.lundi and ac.commercial_record_id = k.record_id
    left join agg_b ab on k.ligne = 'total' and ab.lundi = w.lundi and ab.bloc = k.bloc
    left join agg_cn acn on k.ligne = 'commercial' and acn.lundi = w.lundi_n1 and acn.commercial_record_id = k.record_id
    left join agg_bn abn on k.ligne = 'total' and abn.lundi = w.lundi_n1 and abn.bloc = k.bloc
   order by w.lundi, k.ordre, k.nom;
$$;

create function public.clients_non_appeles(p_maintenant timestamptz default now(), p_commercial text default null)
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
  with clients as materialized (
    select cr.client_record_id, cr.commercial_record_id, cr.bloc, cl.telephone_hache, cl.dernier_appel_aircall
      from (select x.* from public.clients_reference(v_aujourdhui) x where p_commercial is null
            union all
            select y.* from public.clients_reference_de(p_commercial, v_aujourdhui) y where p_commercial is not null) cr
      join public.airtable_clients cl on cl.record_id = cr.client_record_id
  ),
  appels as materialized (
    select a.numero_hache, a.dernier
      from public.derniers_appels(p_maintenant, coalesce((select array_agg(distinct x.telephone_hache) from clients x where x.telephone_hache is not null), '{}')) a
  ),
  couverture_sources as (
    select public.jour_paris(pr.aircall) as aircall, public.jour_paris(pr.flunter) as flunter from public.premiers_appels(p_maintenant) pr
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
    select x.client_record_id, x.commercial_record_id, x.bloc, x.telephone_hache,
           greatest(x.dernier_appel_aircall, d.dernier) as dernier
      from clients x
      left join appels d on d.numero_hache = x.telephone_hache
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
   where p_commercial is null or l.record_id = p_commercial
   order by l.ordre, l.nom;
end;
$$;

create or replace function public.clients_a_reinscrire_page(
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
      from (select x.* from public.clients_reference(public.jour_paris(p_maintenant)) x where p_commercial is null
            union all
            select y.* from public.clients_reference_de(p_commercial, public.jour_paris(p_maintenant)) y where p_commercial is not null) cr
     where not cr.reinscrit
  ),
  p as materialized (
    select c.*, cl.specialite, cl.telephone_hache, cl.dernier_appel_aircall
      from c join public.airtable_clients cl on cl.record_id = c.client_record_id
     where c.rang > p_decalage and c.rang <= p_decalage + p_limite
  )
  select p.rang, p.nb_total, p.client_record_id, p.commercial_record_id, p.nom, p.bloc, nullif(btrim(p.specialite), ''),
         p.montant_reference::numeric(12, 2), x.dernier, public.jour_paris(p_maintenant) - public.jour_paris(x.dernier),
         case when x.dernier is not null then 'appele' when p.telephone_hache is not null then 'jamais' else 'sans_numero' end
    from p
    left join public.derniers_appels(p_maintenant, coalesce((select array_agg(distinct y.telephone_hache) from p y where y.telephone_hache is not null), '{}')) d
      on d.numero_hache = p.telephone_hache
    cross join lateral (select greatest(p.dernier_appel_aircall, d.dernier) as dernier) x
   order by p.rang;
end;
$$;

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
  -- La personne, et l'équipe seulement si elle sert de repère (une freelance n'en a pas).
  gens as materialized (
    select o.commercial_record_id as id, o.bloc, o.commercial_record_id = q.id as elle
      from qui q cross join public.ordre_personnes() o
     where public.bloc_activite(o.perimetre) in ('equipe', 'freelances') and (o.commercial_record_id = q.id or (q.bloc = 'equipe' and o.bloc = 'equipe'))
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
     where (g.elle or not j.avant) and not exists (select 1 from absents x where x.id = g.id and x.jour = j.jour)
  ),
  -- Les appels de la fiche, lus une seule fois : la période pour tous, la période d'avant pour elle seule. Jour : même règle que jour_paris, écrite ici pour
  -- ne pas appeler une fonction par appel.
  appels as materialized (
    select a.commercial_record_id as id, a.numero_hache, a.debut, (a.debut at time zone 'Europe/Paris')::date as jour,
           coalesce(a.duree_conversation > s.decroche, false) as decroche
      from b cross join s
      cross join lateral public.appels_fiche(p_commercial, (select array_agg(g.id) from gens g), b.debut_avant, b.debut, b.fin) a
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
  -- Panier moyen (C13), comme ventes_par_ligne : CA net divisé par le nombre de ventes. Lu une fois pour les deux périodes.
  ventes as materialized (
    select v.commercial_record_id as id, v.bloc, v.date_ca, v.montant_final, v.vente from b cross join lateral public.ca_attribue_rapide(b.debut_avant, b.fin, b.aujourdhui) v
  ),
  ven as materialized (
    select x.avant, x.cle, x.n, case when x.n > 0 then (floor(x.ca * 100 / x.n + 0.5) / 100)::numeric(12, 2) end as panier_moyen
      from (
        select p.avant, k.cle, (count(*) filter (where v.vente))::int as n, coalesce(sum(v.montant_final), 0)::numeric(12, 2) as ca
          from b cross join qui q cross join periodes p
          cross join lateral (select q.id as cle union all select 'equipe' where not p.avant) k
          left join ventes v on v.date_ca between p.debut and p.fin and (v.id = k.cle or (k.cle = 'equipe' and v.bloc = 'equipe'))
         where p.debut >= b.ventes_depuis or not p.avant
         group by p.avant, k.cle) x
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
    select 'panier_moyen', v.cle, v.avant, v.panier_moyen, v.n, v.n, null from ven v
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

create function public.fiche_commercial(p_commercial text, p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (etapes jsonb, constat jsonb, sujets jsonb, suivi jsonb)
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
    select m.* from qui q cross join b cross join lateral public.mois_commercial(q.id, b.aujourdhui, b.aujourdhui) m
  ),
  sans_vente as materialized (
    select v.* from qui q cross join b cross join lateral public.jours_sans_vente_de(q.id, b.aujourdhui) v
  ),
  -- Clients à réinscrire (C23), comme clients_a_reinscrire ; règle non vérifiée : « non disponible », jamais zéro.
  clients as materialized (
    select r.ok as disponible, case when r.ok then extract(year from b.aujourdhui)::int - 1 end as annee_reference, c.nb_a_reinscrire, case when r.ok then c.montant_reference end as montant_reference
      from b cross join (select coalesce((select rr.etat = 'ok' from public.regle_reinscription rr), false) as ok) r
      cross join lateral (
        select count(*)::int as nb_a_reinscrire, coalesce(sum(x.montant_reference), 0)::numeric(12, 2) as montant_reference
          from public.clients_reference_de(p_commercial, b.aujourdhui) x where not x.reinscrit) c
  ),
  faits (place, code, valeurs) as (
    select 1, 'conge', jsonb_build_object('au', c.au, 'retour', c.retour) from conge c
    union all
    select 2, 'serie_sans_vente', jsonb_build_object('nb_jours', v.nb_jours, 'derniere_vente', v.derniere_vente)
      from qui q cross join b cross join f cross join sans_vente v
     where not f.ventes_en_retard and q.bloc = 'equipe' and v.nb_jours >= public.reglage('jours_sans_vente')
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
      from f cross join clients c
     where not f.ventes_en_retard and c.disponible and c.nb_a_reinscrire > 0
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
         coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'valeurs', x.valeurs) order by x.place) from (select * from faits order by place limit 3) x), '[]'::jsonb),
         jsonb_build_object(
           'mois', (select to_jsonb(m) from mois m),
           'jours_sans_vente', (select v.nb_jours from sans_vente v),
           'clients', (select jsonb_build_object('disponible', c.disponible, 'annee_reference', c.annee_reference, 'montant_reference', c.montant_reference) from clients c))
    from qui q cross join b cross join f;
$$;

create function public.fiche_detail(p_commercial text, p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
returns table (
  clients_non_appeles_connus boolean, clients_non_appeles integer, devis_en_attente integer, devis_montant numeric(12, 2),
  delai_signature_jours numeric(12, 1), desinscriptions_montant_pct numeric(12, 1), desinscriptions_nombre_pct numeric(12, 1),
  desinscriptions_jours_recents integer, desinscriptions_delai_jours integer,
  types_connus boolean, ventes integer, ventes_sans_client integer, ca_sans_client numeric(12, 2), part_sans_client_pct numeric(12, 1)
)
  language sql stable security invoker set search_path = ''
as $$
  with qui as materialized (
    select o.commercial_record_id as id, public.jour_paris(p_maintenant) as aujourdhui, coalesce(p_jour, public.jour_paris(p_maintenant)) as jour
      from public.ordre_personnes() o where o.commercial_record_id = p_commercial
  ),
  -- Un client jamais appelé compte ; sans appels complets sur toute la durée, pas de chiffre (C43).
  app as (
    select (a.nb_non_appeles + a.nb_jamais_appeles)::int as nb
      from public.clients_non_appeles(p_maintenant, p_commercial) a where a.disponible and a.couverture_complete
  ),
  att as (
    select count(*)::int as nb, coalesce(sum(d.montant_final), 0)::numeric(12, 2) as montant
      from public.devis_envoyes(p_maintenant) d where not d.archive and d.commercial_record_id = p_commercial
  ),
  sig as (
    select g.delai_moyen_jours as delai
      from qui q cross join lateral public.signature_devis(p_periode, q.jour, q.aujourdhui, p_du) g where g.commercial_record_id = q.id
  ),
  des as (
    select t.* from qui q cross join lateral public.taux_desinscription(p_periode, q.jour, q.aujourdhui, p_du) t where t.commercial_record_id = q.id
  ),
  types as (
    select coalesce(bool_and(t.disponible), true) as connus,
           (coalesce(sum(t.nb_transactions) filter (where t.commercial_record_id = q.id), 0))::int as ventes,
           (coalesce(sum(t.nb_transactions) filter (where t.commercial_record_id = q.id and not t.client_rattache), 0))::int as sans_client,
           max(t.ca) filter (where t.commercial_record_id = q.id and not t.client_rattache) as ca,
           max(t.part_pct) filter (where t.commercial_record_id = q.id and not t.client_rattache) as part
      from qui q cross join lateral public.parts_type_client(p_periode, q.jour, q.aujourdhui, p_du) t
  )
  select (select count(*) = 1 from app), (select a.nb from app a), att.nb, att.montant,
         (select s.delai from sig s), des.taux_montant_pct, des.taux_nombre_pct, des.jours_recents, des.delai_jours,
         ty.connus, ty.ventes, ty.sans_client, ty.ca, ty.part
    from qui cross join att cross join des cross join types ty;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique ; le serveur lit.
-- ---------------------------------------------------------------------------

revoke all on function
  public.ca_attribue_rapide(date, date, date),
  public.appels_fiche(text, text[], date, date, date),
  public.clients_reference_de(text, date),
  public.jours_sans_vente_de(text, date),
  public.mois_commercial(text, date, date),
  public.historique_hebdo(date, text),
  public.clients_non_appeles(timestamptz, text),
  public.fiche_commercial(text, text, date, timestamptz, date),
  public.fiche_detail(text, text, date, timestamptz, date)
from public, anon, authenticated, service_role;

grant execute on function
  public.ca_attribue_rapide(date, date, date),
  public.appels_fiche(text, text[], date, date, date),
  public.clients_reference_de(text, date),
  public.jours_sans_vente_de(text, date),
  public.mois_commercial(text, date, date),
  public.historique_hebdo(date, text),
  public.clients_non_appeles(timestamptz, text),
  public.fiche_commercial(text, text, date, timestamptz, date),
  public.fiche_detail(text, text, date, timestamptz, date)
to service_role;
