-- Lot 8 ter : période libre dans la vue détaillée, textes propres, alerte seule jamais reprise dans le brief.
--
--   1. bornes_periode accepte « personnalisee » (du = p_du, au = p_jour). Les quatre KPI qui
--      dépendent de la période prennent p_du en DERNIER paramètre, null par défaut : l'application
--      déjà en ligne continue de les appeler sans lui.
--   2. C22 : le taux de désinscription garde son calcul (toutes les ventes de la période) et rend le
--      nombre de jours récents, pour la mention « Provisoire » de l'écran.
--   3. C26 : toute période de deux jours ou plus dont les appels sont complets ; sinon un motif.
--   4. Type de client : connu pour une seule année ; hors d'elle, un motif.
--   5. historique_kpi : bornes du choix de période, lues par l'écran.
--   6. Textes : libellés des réglages et motifs, sans référence interne. Aucune valeur de réglage
--      ne change et aucune ligne du journal des alertes n'est réécrite.
--   7. Brief : ses alertes sont celles de brief_id, jamais une alerte envoyée seule.

-- ---------------------------------------------------------------------------
-- 1. Bornes et historique
-- ---------------------------------------------------------------------------

drop function public.taux_desinscription(text, date, date);
drop function public.ca_par_dimension(text, text, date, date);
drop function public.clients_par_type(text, date, date);
drop function public.conversion_appels(text, date, timestamptz);
drop function public.bornes_periode(text, date);

-- semaine (lundi au dimanche), mois calendaire, 90 derniers jours (p_jour compris),
-- personnalisee (de p_du à p_jour, compris).
create function public.bornes_periode(p_periode text, p_jour date, p_du date default null)
returns table (debut date, fin date)
  language plpgsql immutable security invoker set search_path = ''
as $$
begin
  if p_periode = 'semaine' then
    debut := date_trunc('week', p_jour::timestamp)::date; fin := debut + 6;
  elsif p_periode = 'mois' then
    debut := date_trunc('month', p_jour::timestamp)::date; fin := (debut + interval '1 month')::date - 1;
  elsif p_periode = '90_jours' then
    debut := p_jour - 89; fin := p_jour;
  elsif p_periode = 'personnalisee' then
    if p_du is null or p_du > p_jour then
      raise exception 'période personnalisée : date de début absente ou après la date de fin (du %, au %)', p_du, p_jour;
    end if;
    debut := p_du; fin := p_jour;
  else
    raise exception 'période inconnue « % » (attendu : semaine, mois, 90_jours, personnalisee)', p_periode;
  end if;
  return next;
end;
$$;

-- Premier jour de Paris où les appels des DEUX sources sont complets : le lendemain du premier
-- appel connu de la source la plus récente (ce premier jour-là a commencé avant la collecte).
-- null si une source n'a aucun appel. Aircall = l'API et la reprise de l'historique HubSpot.
create function public.debut_appels_complets() returns date
  language sql stable security invoker set search_path = ''
as $$
  with s as (
    select public.jour_paris(least((select min(a.started_at) from public.aircall_calls a),
                                   (select min(h.started_at) from public.hubspot_aircall_calls h))) as aircall,
           public.jour_paris((select min(f.debut) from public.flunter_calls f)) as flunter
  )
  select case when s.aircall is not null and s.flunter is not null then greatest(s.aircall, s.flunter) + 1 end from s;
$$;

-- Bornes du choix de période de la vue détaillée : ventes depuis la couverture du CA (C15),
-- appels depuis le premier jour complet, une année au plus (366 jours, année bissextile comprise).
create function public.historique_kpi()
returns table (debut_ventes date, debut_appels date, duree_max_jours integer)
  language sql stable security invoker set search_path = ''
as $$
  select public.couverture_ca(), public.debut_appels_complets(), 366;
$$;

-- ---------------------------------------------------------------------------
-- 2. C22 : taux de désinscription sur toute période, et jours de ventes récents
-- ---------------------------------------------------------------------------

-- Corps du lot 6, inchangé (rattachement par la date CA et le commercial du CA, C2) : toutes les
-- ventes de la période comptent. Le délai de maturité (réglage) ne sert qu'à la mention
-- « Provisoire » : jours_periode = jours de la période déjà commencés (aujourd'hui compris),
-- jours_recents = ceux d'entre eux qui ont moins que ce délai. mure et mure_le : comme au lot 6.
create function public.taux_desinscription(p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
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
      cross join lateral public.ca_attribue(b.debut, b.fin, b.aujourdhui) a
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

-- ---------------------------------------------------------------------------
-- CA net par format et par spécialité (corps du lot 6, période libre)
-- ---------------------------------------------------------------------------

create function public.ca_par_dimension(p_dimension text, p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  periode text, debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text,
  valeur text, ca numeric(12, 2), nb_transactions integer, ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_aujourdhui date := coalesce(p_aujourdhui, public.aujourdhui_paris());
  v_debut date;
  v_fin date;
begin
  if p_dimension not in ('format', 'specialite') then
    raise exception 'ca_par_dimension : dimension inconnue « % » (attendu : format, specialite)', p_dimension;
  end if;
  select bp.debut, bp.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui), p_du) bp;

  return query
  with t as (
    select a.commercial_record_id, a.bloc, coalesce(a.montant_final, 0) as montant,
           case when p_dimension = 'format' then tr.format else nullif(btrim(tr.specialite), '') end as valeur
      from public.ca_attribue(v_debut, v_fin, v_aujourdhui) a
      join public.airtable_transactions tr on tr.record_id = a.record_id
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30), ('en_attente', 40)
  ),
  lignes as (
    select pa.bloc, 'commercial'::text as ligne, pa.record_id, pa.nom, t.valeur, sum(t.montant) as ca, count(*)::int as n, bl.ordre
      from public.personnes_affichees() pa
      join blocs bl on bl.bloc = pa.bloc
      join t on t.commercial_record_id = pa.record_id
     group by pa.bloc, pa.record_id, pa.nom, t.valeur, bl.ordre
    union all
    select bl.bloc, 'total', null, null, t.valeur, sum(t.montant), count(*)::int, bl.ordre + 5
      from blocs bl
      join t on t.bloc = bl.bloc
     group by bl.bloc, t.valeur, bl.ordre
    union all
    select 'total', 'total', null, null, t.valeur, sum(t.montant), count(*)::int, 90
      from t
     group by t.valeur
  )
  select p_periode, v_debut, v_fin, l.bloc, l.ligne, l.record_id, l.nom, l.valeur, l.ca::numeric(12, 2), l.n, l.ordre
    from lignes l
   order by l.ordre, l.nom, l.ca desc, l.valeur nulls last;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Nouveaux clients et clients existants (corps du lot 6, période libre, année connue)
-- ---------------------------------------------------------------------------

create function public.clients_par_type(p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  disponible boolean, motif text, periode text, debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text,
  client_rattache boolean, type_client text, ca numeric(12, 2), nb_clients integer, nb_transactions integer, ordre integer
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  v_aujourdhui date := coalesce(p_aujourdhui, public.aujourdhui_paris());
  v_debut date;
  v_fin date;
  v_motif text;
begin
  select bp.debut, bp.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui), p_du) bp;
  select case
           when r.etat is distinct from 'ok' then 'la liste des clients et de leurs inscriptions n''a pas pu être vérifiée dans Airtable'
           when l.etat is distinct from 'ok' then 'le lien entre les ventes et les clients n''a pas pu être vérifié dans Airtable'
           -- Le champ Airtable ne donne le type que pour l'année du nom de la colonne (type_client_2026).
           when v_debut < date '2026-01-01' or least(v_fin, v_aujourdhui) > date '2026-12-31'
             then 'Airtable ne donne le type de client que pour l''année 2026, et la période en sort'
         end
    into v_motif
    from (select 1) x
    left join public.regle_reinscription r on true
    left join public.regle_liens_clients l on true;
  if v_motif is not null then
    return query select false, v_motif, p_periode, v_debut, v_fin, null::text, null::text, null::text, null::text,
                        null::boolean, null::text, null::numeric(12, 2), 0, 0, 0;
    return;
  end if;

  return query
  with t as (
    select c.*, c.client_record_id is not null as rattache from public.client_de_transaction(v_debut, v_fin, v_aujourdhui) c
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30), ('en_attente', 40)
  ),
  lignes as (
    select pa.bloc, 'commercial'::text as ligne, pa.record_id, pa.nom, t.rattache, t.type_client,
           sum(t.montant) as ca, count(distinct t.client_record_id)::int as nc, count(*)::int as n, bl.ordre
      from public.personnes_affichees() pa
      join blocs bl on bl.bloc = pa.bloc
      join t on t.commercial_record_id = pa.record_id
     group by pa.bloc, pa.record_id, pa.nom, t.rattache, t.type_client, bl.ordre
    union all
    select bl.bloc, 'total', null, null, t.rattache, t.type_client,
           sum(t.montant), count(distinct t.client_record_id)::int, count(*)::int, bl.ordre + 5
      from blocs bl
      join t on t.bloc = bl.bloc
     group by bl.bloc, t.rattache, t.type_client, bl.ordre
    union all
    select 'total', 'total', null, null, t.rattache, t.type_client,
           sum(t.montant), count(distinct t.client_record_id)::int, count(*)::int, 90
      from t
     group by t.rattache, t.type_client
  )
  select true, null::text, p_periode, v_debut, v_fin, l.bloc, l.ligne, l.record_id, l.nom, l.rattache, l.type_client,
         l.ca::numeric(12, 2), l.nc, l.n, l.ordre
    from lignes l
   order by l.ordre, l.nom, l.rattache desc, l.type_client nulls last;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. C26 : conversion appel décroché vers vente (corps du lot 8, période libre)
-- ---------------------------------------------------------------------------

create function public.conversion_appels(p_periode text, p_jour date default null, p_maintenant timestamptz default now(), p_du date default null)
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

  -- Jours mûrs : un préfixe de la période (jour_ouvre_suivant est croissant).
  select max(d::date), count(*)::int into v_dernier, v_murs
    from generate_series(v_debut::timestamp, v_fin::timestamp, interval '1 day') d
   where public.jour_ouvre_suivant(d::date) < v_aujourdhui;

  return query
  with calendrier as materialized (
    -- Jour ouvré suivant de chaque jour mûr, calculé une fois par jour (pas par contact).
    select d::date as jour, public.jour_ouvre_suivant(d::date) as suivant
      from generate_series(v_debut::timestamp, coalesce(v_dernier, v_debut)::timestamp, interval '1 day') d
     where v_dernier is not null
  ),
  contacts as materialized (
    select cj.jour, cj.commercial_record_id, cj.bloc, cj.numero_hache, k.suivant
      from public.contacts_joints(v_debut, coalesce(v_dernier, v_debut)) cj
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
      from public.ventes_attribuees(v_debut, public.jour_ouvre_suivant(coalesce(v_dernier, v_debut)), v_aujourdhui) va
      join public.client_de_transaction(v_debut, public.jour_ouvre_suivant(coalesce(v_dernier, v_debut)), v_aujourdhui) ct
        on ct.record_id = va.record_id
      join public.airtable_clients cl on cl.record_id = ct.client_record_id
     where va.vente and va.commercial_record_id is not null and cl.telephone_hache is not null
  ),
  e as (
    select c.jour, c.commercial_record_id, c.bloc, c.numero_hache,
           n.telephone_hache is not null as rapproche,
           coalesce(n.nb_clients, 0) > 1 as partage,
           exists (
             select 1
               from ventes_numero v
              where v.telephone_hache = c.numero_hache
                and v.commercial_record_id = c.commercial_record_id
                and v.date_ca in (c.jour, c.suivant)
           ) as converti
      from contacts c
      left join numeros n on n.telephone_hache = c.numero_hache
  ),
  personnes as (
    select cm.record_id, cm.hubspot_name, public.bloc_activite(cm.perimetre) as bloc
      from public.airtable_commerciaux cm
     where cm.statut = 'actif' and public.bloc_activite(cm.perimetre) in ('equipe', 'freelances')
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

-- ---------------------------------------------------------------------------
-- 6 et 7. Retouches ciblées de quatre fonctions longues. Le corps en place est repris tel quel,
-- seul le passage cité change ; un passage introuvable ou présent deux fois arrête la migration.
-- ---------------------------------------------------------------------------

do $migration$
declare
  r record;
  v_def text;
begin
  for r in
    select * from (values
      ('public.evaluer_alertes(bigint, timestamptz)',
       $a$and a.statut_envoi not in ('etat_initial', 'expiree')
                            and public.jour_paris(a.evaluee_le) = v_jour), '[]'::jsonb)$a$,
       $b$and a.brief_id = v_brief), '[]'::jsonb)$b$),
      ('public.alertes_activite(date)',
       $a$format('non évaluée : %s jour(s) retenu(s) sur 28 jours, minimum %s', e.jours, e.jmin)$a$,
       $b$format('non évaluée : %s sur 28 jours, minimum %s', case when e.jours > 1 then e.jours || ' jours retenus' else e.jours || ' jour retenu' end, e.jmin)$b$),
      ('public.clients_non_appeles(timestamptz)',
       $a$coalesce(r.motif, 'règle C17 jamais vérifiée par la collecte Airtable')$a$,
       $b$'la liste des clients et de leurs inscriptions n''a pas pu être vérifiée dans Airtable'$b$),
      ('public.controle_volume_appels(text, timestamptz, timestamptz, integer)',
       $a$format('%s : la source rend %s appels sur la fenêtre relue, la base en connaît déjà %s (baisse brutale de volume)',
                  p_source, p_rendus, v_connus)$a$,
       $b$format('nombre d''appels anormalement bas : %s sur la période relue, contre %s déjà connus', p_rendus, v_connus)$b$)
    ) as t (fonction, avant, apres)
  loop
    v_def := replace(pg_get_functiondef(r.fonction::regprocedure), chr(13), '');
    if (length(v_def) - length(replace(v_def, r.avant, ''))) <> length(r.avant) then
      raise exception 'lot 8 ter : passage attendu introuvable ou multiple dans %', r.fonction;
    end if;
    execute replace(v_def, r.avant, r.apres);
  end loop;
end;
$migration$;

-- Libellés des réglages : mêmes explications, sans référence interne. « valeur » n'est pas
-- touchée : le journal des réglages (déclencheur sur valeur) ne reçoit aucune ligne.
update public.reglages r set libelle = n.libelle
  from (values
    ('objectif_equipe_hebdo', 'Objectif de CA de l''équipe, par semaine'),
    ('retard_collecte_heures', 'Délai au-delà duquel une source est signalée en retard'),
    ('debut_couverture_n1', 'Les ventes sont complètes à partir de cette date (comparaisons avec l''année précédente)'),
    ('seuil_decroche_secondes', 'Temps de conversation au-delà duquel un appel est décroché'),
    ('heure_brief_matin', 'Heure du brief du matin, heure de Paris'),
    ('heure_fin_brief_matin', 'Heure limite du brief du matin, heure de Paris : à partir de cette heure, aucun brief ne part ce jour-là'),
    ('heure_alerte_mercredi', 'Heure de l''alerte « équipe sous le seuil » du mercredi soir, heure de Paris'),
    ('seuil_alerte_mercredi_pct', 'Alerte du mercredi : CA de la semaine à date sous ce pourcentage de l''objectif d''équipe'),
    ('seuil_baisse_n1_pct', 'Alerte : CA de la semaine inférieur d''au moins ce pourcentage à la même semaine de l''année précédente'),
    ('seuil_devis_jours', 'Alerte : devis non signé depuis plus de ce nombre de jours calendaires depuis sa création'),
    ('jours_sans_vente', 'Alerte : ce nombre de jours ouvrés consécutifs terminés sans vente, par commercial'),
    ('heure_limite_premier_appel', 'Alerte : premier appel sortant du dernier jour ouvré après cette heure, heure de Paris'),
    ('seuil_baisse_activite_pct', 'Alerte : appels passés du dernier jour ouvré inférieurs d''au moins ce pourcentage à la moyenne du commercial sur 28 jours'),
    ('jours_min_moyenne_activite', 'Alerte « activité en baisse » : nombre minimum de jours retenus sur les 28 jours précédents pour l''évaluer'),
    ('delai_expiration_envoi_heures', 'Une alerte ou un brief non envoyé dans ce délai après son évaluation ne part jamais'),
    ('delai_maturite_desinscriptions_jours', 'Taux de désinscription : mention « Provisoire » tant que des ventes de la période ont moins de ce nombre de jours (95 % des désinscriptions arrivent en 120 jours)'),
    ('seuil_clients_non_appeles_jours', 'Clients de l''année écoulée non appelés depuis plus de ce nombre de jours'),
    ('taux_variable_pct', 'Variable estimé : ce pourcentage du CA net du mois à date, par commercial de l''équipe (freelances exclus)')
  ) as n (cle, libelle)
 where r.cle = n.cle;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on function public.verifier_absence(), public.journaliser_absence(), public.poser_auteur_absence(text) from service_role;
revoke all on function public.declencher_alertes() from service_role;

grant execute on function
  public.bornes_periode(text, date, date),
  public.debut_appels_complets(),
  public.historique_kpi(),
  public.taux_desinscription(text, date, date, date),
  public.ca_par_dimension(text, text, date, date, date),
  public.clients_par_type(text, date, date, date),
  public.conversion_appels(text, date, timestamptz, date),
  public.evaluer_alertes(bigint, timestamptz),
  public.alertes_activite(date),
  public.clients_non_appeles(timestamptz),
  public.controle_volume_appels(text, timestamptz, timestamptz, integer)
to service_role;
