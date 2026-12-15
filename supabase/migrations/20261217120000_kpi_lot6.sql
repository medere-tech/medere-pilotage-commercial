-- Lot 6 : KPI de priorité 2 et 3 (vue détaillée). Décisions de Déthié du 15/12/2026
-- (cadrage, règles C22 à C24) et KPI du brief sans décision nouvelle.
--
--   C22  taux de désinscription par période de vente (date CA), en montant et en nombre,
--        avec la maturité de la période (réglage « délai de maturité ») ;
--   C23  clients 2025 non appelés depuis plus de N jours (réglage), dernier appel = le plus
--        récent entre le champ Airtable « Last Aircall call timestamp » et les appels
--        sortants en base vers le numéro haché (Aircall et Flunter, après C3), avec la
--        couverture de chaque source calculée depuis les données ;
--   C24  variable estimé = taux (réglage) du CA net du mois à date, équipe des 8 ;
--   CA net par format et par spécialité ; nouveaux et existants (« Type de client en
--   2026 », par les liens Airtable vérifiés dans le schéma) ; jours ouvrés sans vente
--   (une seule fonction, partagée avec l'alerte C18 d).
-- Une seule implémentation par indicateur : les fonctions existantes (ca_attribue,
-- ca_par_ligne, ventes_attribuees, jours_ouvres, clients_reference, appels_sortants)
-- sont réutilisées, jamais recopiées.

-- ---------------------------------------------------------------------------
-- Réglages (CLAUDE.md, « Où se règle quoi ») : en base, jamais en dur
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('delai_maturite_desinscriptions_jours', 120, 'jours',
   'Taux de désinscription : une période de vente est mûre quand son dernier jour a au moins ce nombre de jours (C22 ; mesure du lot 6 : 95 % des désinscriptions arrivent en 120 jours)'),
  ('seuil_clients_non_appeles_jours', 60, 'jours',
   'Clients 2025 non appelés depuis plus de ce nombre de jours (C23, seuil de départ à ajuster)'),
  ('taux_variable_pct', 5.5, '%', 'Variable estimé : ce pourcentage du CA net du mois à date, par commercial de l''équipe des 8 (C24)');

-- ---------------------------------------------------------------------------
-- Données collectées en plus (ADR-006 : identifiants techniques seulement)
-- ---------------------------------------------------------------------------

-- Transactions : format (code traduit de l'ID d'option ; « inconnu » pour une option que
-- le code ne connaît pas, signalée par la collecte), spécialité (texte tel quel) et liens
-- vers l'inscription ou la désinscription d'origine (exactement un lien, sinon null).
alter table public.airtable_transactions
  add column inscription_record_id    text,
  add column desinscription_record_id text,
  add constraint airtable_transactions_format_check check (
    format in ('e_learning', 'classe_virtuelle', 'presentiel', 'hybride', 'classe_virtuelle_en_double', 'inconnu')
  );

-- Désinscriptions : l'inscription annulée (lien « Lien Inscriptions », exactement un).
alter table public.airtable_desinscriptions
  add column inscription_record_id text;

-- Liens transaction → client vérifiés dans le schéma par la collecte (comme la règle C17).
-- Fail-closed : sans ligne « ok », le KPI nouveaux / existants est « en attente ».
create table public.regle_liens_clients (
  id     smallint primary key default 1,
  etat   text not null,
  motif  text,
  lue_le timestamptz not null,
  constraint regle_liens_clients_singleton check (id = 1),
  constraint regle_liens_clients_etat_check check (etat in ('ok', 'en_attente')),
  constraint regle_liens_clients_coherence check ((etat = 'ok') = (motif is null))
);

comment on table public.regle_liens_clients is
  'Liens transaction → inscription / désinscription → client tels que la collecte les a vérifiés dans le schéma Airtable. Une seule ligne.';

alter table public.regle_liens_clients enable row level security;

-- La table Désinscriptions est relue en entier à chaque collecte : même garde-fou.
create or replace function public.rapprocher_ids(p_table text, p_ids text[]) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_existantes integer;
  v_a_supprimer integer;
  v_maximum integer;
begin
  if p_table not in ('airtable_transactions', 'airtable_devis', 'airtable_commerciaux', 'airtable_clients', 'airtable_inscriptions',
                     'airtable_desinscriptions') then
    raise exception 'rapprocher_ids : table « % » non autorisée', p_table;
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'rapprocher_ids, % : lecture vide, aucune suppression', p_table;
  end if;
  execute format('select count(*) from public.%I', p_table) into v_existantes;
  execute format('select count(*) from public.%I where not (record_id = any ($1))', p_table)
    into v_a_supprimer using p_ids;
  v_maximum := greatest(5, floor(v_existantes * 0.01)::int);
  if v_a_supprimer > v_maximum then
    raise exception 'rapprocher_ids, % : % suppressions sur % lignes refusées (maximum %)',
      p_table, v_a_supprimer, v_existantes, v_maximum;
  end if;
  execute format('delete from public.%I where not (record_id = any ($1))', p_table) using p_ids;
  return v_a_supprimer;
end;
$$;

-- ---------------------------------------------------------------------------
-- Périodes des KPI détaillés : mêmes bornes que signature_devis (C16)
-- ---------------------------------------------------------------------------

-- semaine (lundi au dimanche), mois calendaire, 90 derniers jours (p_jour compris).
create function public.bornes_periode(p_periode text, p_jour date)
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
  else
    raise exception 'période inconnue « % » (attendu : semaine, mois, 90_jours)', p_periode;
  end if;
  return next;
end;
$$;

-- Pourcentage à une décimale, demi vers le haut ; null sans dénominateur positif.
create function public.pourcentage_1(p_numerateur numeric, p_denominateur numeric) returns numeric(12, 1)
  language sql immutable security invoker set search_path = ''
as $$
  select case when p_denominateur > 0 then (floor(p_numerateur * 1000 / p_denominateur + 0.5) / 10)::numeric(12, 1) end;
$$;

-- Commerciaux affichés et blocs, dans l'ordre des écrans du CA (ca_par_ligne).
create function public.personnes_affichees()
returns table (record_id text, nom text, bloc text, ordre integer)
  language sql stable security invoker set search_path = ''
as $$
  select c.record_id, c.hubspot_name, public.bloc_du_perimetre(c.perimetre),
         case public.bloc_du_perimetre(c.perimetre) when 'equipe' then 10 else 20 end
    from public.airtable_commerciaux c
   where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null;
$$;

-- ---------------------------------------------------------------------------
-- C22 : taux de désinscription par période de vente
-- ---------------------------------------------------------------------------

-- Rattachement par la date CA de la transaction (une désinscription porte la date de la
-- vente qu'elle annule : 1 149 rapprochements sur 1 150 vérifiés le 15/12/2026), et par le
-- commercial du CA (ca_attribue, C2). « En montant » = montant désinscrit ÷ montant inscrit
-- (taux de pilotage) ; « en nombre » = désinscriptions ÷ inscriptions. Inscrit = type
-- Inscription seul (une désinscription n'annule qu'une inscription) ; aucun inscrit : pas
-- de taux. Mûre : la période a au moins le délai du réglage depuis son dernier jour.
create function public.taux_desinscription(p_periode text, p_jour date default null, p_aujourdhui date default null)
returns table (
  periode text, debut date, fin date, mure boolean, mure_le date,
  bloc text, ligne text, commercial_record_id text, nom text,
  montant_inscrit numeric(12, 2), montant_desinscrit numeric(12, 2), taux_montant_pct numeric(12, 1),
  nb_inscriptions integer, nb_desinscriptions integer, taux_nombre_pct numeric(12, 1), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  b as (
    select bp.debut, bp.fin, p.aujourdhui, public.reglage('delai_maturite_desinscriptions_jours')::int as delai
      from p cross join lateral public.bornes_periode(p_periode, coalesce(p_jour, p.aujourdhui)) bp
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
         l.bloc, l.ligne, l.record_id, l.nom,
         l.inscrit::numeric(12, 2), l.desinscrit::numeric(12, 2), public.pourcentage_1(l.desinscrit, l.inscrit),
         l.n_ins, l.n_des, public.pourcentage_1(l.n_des, l.n_ins), l.ordre
    from lignes l cross join b
   order by l.ordre, l.nom;
$$;

-- ---------------------------------------------------------------------------
-- CA net par format et par spécialité
-- ---------------------------------------------------------------------------

-- valeur : code de format (lu par ID d'option) ou spécialité telle quelle ; null =
-- « non renseigné » (vide ou blanc), toujours compté. Une ligne par commercial affiché,
-- par bloc et au total, pour chaque valeur présente dans la période.
create function public.ca_par_dimension(p_dimension text, p_periode text, p_jour date default null, p_aujourdhui date default null)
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
  select bp.debut, bp.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui)) bp;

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
-- Nouveaux clients et clients existants (« Type de client en 2026 »)
-- ---------------------------------------------------------------------------

-- Client d'une transaction, par les liens Airtable vérifiés dans le schéma :
--   Inscription    → son inscription (lien « Inscriptions ») → client (lien « RPPS ») ;
--   Désinscription → sa désinscription → l'inscription annulée (« Lien Inscriptions ») → client ;
--   Devis          → aucun lien vers un client dans la table Transactions.
-- Lien absent, inscription inconnue ou liée à zéro ou plusieurs clients : pas de client
-- (« client non rattaché »), jamais deviné.
create function public.client_de_transaction(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, commercial_record_id text, bloc text, montant numeric, client_record_id text, type_client text)
  language sql stable security invoker set search_path = ''
as $$
  select a.record_id, a.commercial_record_id, a.bloc, coalesce(a.montant_final, 0), cl.record_id, cl.type_client_2026
    from public.ca_attribue(p_debut, p_fin, p_aujourdhui) a
    join public.airtable_transactions tr on tr.record_id = a.record_id
    left join public.airtable_desinscriptions d on tr.type = 'desinscription' and d.record_id = tr.desinscription_record_id
    left join public.airtable_inscriptions i
           on i.record_id = case tr.type when 'inscription' then tr.inscription_record_id
                                         when 'desinscription' then d.inscription_record_id end
    left join public.airtable_clients cl on cl.record_id = i.client_record_id;
$$;

-- CA net, nombre de clients distincts et de transactions par type de client, par
-- commercial (commercial du CA, C2), par bloc et au total. type_client : la valeur
-- Airtable telle quelle (« Nouveau », « Existant ») ; null = non renseigné.
-- client_rattache = faux : transaction sans client (devis, lien absent).
create function public.clients_par_type(p_periode text, p_jour date default null, p_aujourdhui date default null)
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
  select bp.debut, bp.fin into v_debut, v_fin from public.bornes_periode(p_periode, coalesce(p_jour, v_aujourdhui)) bp;
  select case
           when r.etat is distinct from 'ok' then 'clients et inscriptions non collectés : ' || coalesce(r.motif, 'règle C17 jamais vérifiée')
           when l.etat is distinct from 'ok' then coalesce(l.motif, 'liens transaction → client jamais vérifiés par la collecte')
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
-- Jours ouvrés terminés sans vente (C13), par commercial : UNE seule fonction,
-- lue par la vue détaillée et par l'alerte C18 (d)
-- ---------------------------------------------------------------------------

-- Pour chaque commercial rattachable affiché (équipe et freelances) : sa dernière vente
-- d'un jour ouvré terminé (une vente du week-end ou d'un férié ne coupe pas une série,
-- Q23), le premier jour ouvré qui la suit et le nombre de jours ouvrés terminés depuis.
-- Fenêtre relue : 400 jours ; sans vente dans la fenêtre, le compte porte sur toute la
-- fenêtre et aucune_vente_fenetre est vrai.
create function public.jours_sans_vente(p_jour date default null)
returns table (
  bloc text, commercial_record_id text, nom text, derniere_vente date, debut_serie date,
  nb_jours integer, aucune_vente_fenetre boolean, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with j as (
    select coalesce(p_jour, public.aujourdhui_paris()) as jour
  ),
  ouvres as (
    select o.jour from j cross join lateral public.jours_ouvres(j.jour - 400, j.jour - 1) o
  ),
  ventes as (
    select va.commercial_record_id, max(va.date_ca) as derniere
      from j cross join lateral public.ventes_attribuees(j.jour - 400, j.jour - 1, j.jour) va
     where va.vente and va.commercial_record_id is not null and va.date_ca in (select o.jour from ouvres o)
     group by va.commercial_record_id
  )
  select r.bloc, r.record_id, r.nom, v.derniere,
         (select min(o.jour) from ouvres o where v.derniere is null or o.jour > v.derniere),
         (select count(*) from ouvres o where v.derniere is null or o.jour > v.derniere)::int,
         v.derniere is null,
         case r.bloc when 'equipe' then 10 else 20 end
    from public.commerciaux_rattachables() r
    left join ventes v on v.commercial_record_id = r.record_id
   order by 8, r.nom;
$$;

-- ---------------------------------------------------------------------------
-- C24 : variable estimé
-- ---------------------------------------------------------------------------

-- Taux (réglage) du CA net du mois à date (aujourd'hui compris ; mois passé : le mois
-- entier), par commercial de l'équipe des 8 (« Équipe » et « Équipe - CA seulement »),
-- freelances exclus. CA par ca_par_ligne (même chiffre que la vue Mois). Arrondi au
-- centime, demi vers le haut. « Estimé » : le CA net du mois peut encore baisser.
-- Total équipe = somme des variables arrondies.
create function public.variable_estime(p_jour date default null, p_aujourdhui date default null)
returns table (
  debut date, fin date, taux_pct numeric(12, 2), ligne text, commercial_record_id text, nom text,
  ca_net numeric(12, 2), variable numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as aujourdhui
  ),
  b as (
    select bp.debut, least(bp.fin, p.aujourdhui) as fin, p.aujourdhui, public.reglage('taux_variable_pct') as taux
      from p cross join lateral public.bornes_periode('mois', coalesce(p_jour, p.aujourdhui)) bp
  ),
  l as (
    select c.commercial_record_id, c.nom, c.ca, (floor(c.ca * b.taux + 0.5) / 100)::numeric(12, 2) as variable
      from b cross join lateral public.ca_par_ligne(b.debut, b.fin, b.aujourdhui) c
     where c.bloc = 'equipe' and c.ligne = 'commercial'
  )
  select b.debut, b.fin, b.taux::numeric(12, 2), 'commercial', l.commercial_record_id, l.nom, l.ca, l.variable, 10
    from l cross join b
  union all
  select b.debut, b.fin, b.taux::numeric(12, 2), 'total', null, null,
         coalesce(sum(l.ca), 0)::numeric(12, 2), coalesce(sum(l.variable), 0)::numeric(12, 2), 90
    from b left join l on true
   group by b.debut, b.fin, b.taux
  order by 9, 6;
$$;

-- ---------------------------------------------------------------------------
-- C23 : clients 2025 non appelés depuis plus de N jours
-- ---------------------------------------------------------------------------

-- Périmètre et commercial : ceux de C17 (clients_reference : rollup 2025 > 0,
-- « Propriétaire du contact » rapproché, sinon non rattaché). Dernier appel = le plus
-- récent entre le champ Airtable « Last Aircall call timestamp » et les appels SORTANTS
-- en base vers le numéro haché du client (appels_sortants : Aircall API, historique
-- Aircall repris de HubSpot, Flunter ; entrants exclus ; doublons C3 écartés).
-- Âge = aujourd'hui − jour de Paris du dernier appel ; « non appelé » si âge > N (réglage).
-- Sans appel connu : « jamais appelé » si le numéro est haché, sinon « numéro absent ou
-- illisible » (aucun rapprochement possible). Couverture : date du plus ancien appel
-- sortant en base par source ; si la période de N jours commence avant la plus récente
-- de ces deux dates (couverture_depuis, source_limitante) ou qu'une source n'a aucun
-- appel, couverture_complete est faux et les « jamais appelés » ne sont pas fiables
-- (l'écran le dit). Calculé depuis les données : l'avertissement disparaît seul.
create function public.clients_non_appeles(p_maintenant timestamptz default now())
returns table (
  disponible boolean, motif text, seuil_jours integer, depuis date, aircall_depuis date, flunter_depuis date,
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
  v_seuil integer := public.reglage('seuil_clients_non_appeles_jours')::int;
  v_aircall date;
  v_flunter date;
  v_motif text;
begin
  select case when r.etat is distinct from 'ok' then coalesce(r.motif, 'règle C17 jamais vérifiée par la collecte Airtable') end
    into v_motif
    from (select 1) x left join public.regle_reinscription r on true;
  if v_motif is not null then
    return query select false, v_motif, v_seuil, v_aujourdhui - v_seuil, null::date, null::date, false, null::date, null::text,
                        null::text, null::text, null::text, null::text, 0, 0, 0, 0, 0, 0;
    return;
  end if;

  return query
  with appels as materialized (
    select a.source, a.numero_hache, a.debut
      from public.appels_sortants('-infinity'::timestamptz, p_maintenant) a
     where a.doublon_de is null
  ),
  couverture_sources as (
    select public.jour_paris(min(a.debut) filter (where a.source in ('aircall', 'aircall_hubspot'))) as aircall,
           public.jour_paris(min(a.debut) filter (where a.source = 'flunter')) as flunter
      from appels a
  ),
  -- Début de la couverture commune (la plus récente des deux dates) et la source qui la
  -- limite ; une source sans aucun appel limite tout (couverture_depuis null).
  couverture as (
    select s.aircall, s.flunter,
           case when s.aircall is not null and s.flunter is not null then greatest(s.aircall, s.flunter) end as depuis,
           case when s.aircall is null then 'aircall'
                when s.flunter is null then 'flunter'
                when s.aircall >= s.flunter then 'aircall'
                else 'flunter' end as source_limitante
      from couverture_sources s
  ),
  derniers as (
    select a.numero_hache, max(a.debut) as dernier from appels a where a.numero_hache is not null group by a.numero_hache
  ),
  c as (
    select cr.client_record_id, cr.commercial_record_id, cr.bloc, cl.telephone_hache,
           nullif(greatest(coalesce(cl.dernier_appel_aircall, '-infinity'), coalesce(d.dernier, '-infinity')), '-infinity') as dernier
      from public.clients_reference() cr
      join public.airtable_clients cl on cl.record_id = cr.client_record_id
      left join derniers d on d.numero_hache = cl.telephone_hache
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
  select true, null::text, v_seuil, v_aujourdhui - v_seuil, cv.aircall, cv.flunter,
         cv.depuis is not null and v_aujourdhui - v_seuil >= cv.depuis, cv.depuis, cv.source_limitante,
         l.bloc, l.ligne, l.record_id, l.nom, l.n, l.ap, l.na, l.ja, l.ix, l.ordre
    from lignes l cross join couverture cv
   order by l.ordre, l.nom;
end;
$$;

-- Réglages du lot 6, pour l'écran (affichage seul ; modification au lot 7).
create function public.reglages_kpi()
returns table (cle text, valeur numeric, unite text, libelle text)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle
    from public.reglages r
   where r.cle in ('delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct')
   order by r.cle;
$$;


-- ---------------------------------------------------------------------------
-- Alerte C18 (d) : lit désormais jours_sans_vente (une seule définition). Le reste de
-- l'évaluation est repris tel quel du lot 5 ter.
-- ---------------------------------------------------------------------------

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
      from public.devis_attribues() d
      cross join lateral (
        select v_precedent is not null and not (v_precedent - d.cree_le > make_interval(days => v_seuil_devis::int)) as franchi
      ) f
     where d.statut = 'envoye' and d.bloc = 'equipe'
       and p_maintenant - d.cree_le > make_interval(days => v_seuil_devis::int)
     order by d.cree_le, d.record_id
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;

    -- 2c. Jours ouvrés consécutifs sans vente (C13), par commercial de l'équipe.
    v_nb_jours := public.reglage('jours_sans_vente')::int;
    insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                execution_id, brief_id, statut_envoi)
    with derniers as (
      select o.jour from public.jours_ouvres(v_jour - 400, v_jour - 1) o order by o.jour desc limit v_nb_jours
    ),
    series as (
      -- Lot 6 : même fonction que la vue détaillée (jours_sans_vente), équipe seulement.
      select j.commercial_record_id as record_id, j.nom, j.derniere_vente as derniere, j.debut_serie as debut
        from public.jours_sans_vente(v_jour) j
       where j.bloc = 'equipe'
         and (select count(*) from derniers) = v_nb_jours
         and j.nb_jours >= v_nb_jours
    )
    select 'jours_sans_vente', s.record_id || ':' || s.debut, s.debut, v_jour - 1, s.record_id, true,
           jsonb_build_object('jours', (select jsonb_agg(d.jour order by d.jour) from derniers d), 'derniere_vente', s.derniere,
                              'nb_jours', v_nb_jours, 'nom', s.nom),
           p_maintenant, p_execution, v_brief, 'dans_le_brief'
      from series s
     order by s.nom
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;

    -- 2d. Le brief, composé des fonctions existantes.
    -- C21 : CA du dernier jour ouvré strictement avant aujourd'hui (même calendrier
    -- jours_ouvres, même fonction ca_jour). Le CA du week-end et des fériés n'y figure pas ;
    -- il reste compté dans sa semaine. Aucun jour ouvré dans les 31 jours : non disponible.
    select max(o.jour) into v_dernier_ouvre from public.jours_ouvres(v_jour - 31, v_jour - 1) o;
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
             'alertes',
               coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'regle', a.regle, 'commercial_record_id', a.commercial_record_id,
                                                             'devis_record_id', a.devis_record_id, 'valeurs', a.valeurs) order by a.id)
                           from public.alertes a
                          where a.declenchee and a.regle not in ('brief_matin', 'devis_non_signe')
                            and a.statut_envoi not in ('etat_initial', 'expiree')
                            and public.jour_paris(a.evaluee_le) = v_jour), '[]'::jsonb)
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
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on public.regle_liens_clients from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on function public.declencher_alertes() from service_role;

grant select, insert, update on public.regle_liens_clients to service_role;
grant select, insert, update, delete on public.airtable_desinscriptions to service_role;
grant execute on function
  public.rapprocher_ids(text, text[]),
  public.bornes_periode(text, date),
  public.pourcentage_1(numeric, numeric),
  public.personnes_affichees(),
  public.taux_desinscription(text, date, date),
  public.ca_par_dimension(text, text, date, date),
  public.client_de_transaction(date, date, date),
  public.clients_par_type(text, date, date),
  public.jours_sans_vente(date),
  public.variable_estime(date, date),
  public.clients_non_appeles(timestamptz),
  public.reglages_kpi(),
  public.evaluer_alertes(bigint, timestamptz)
to service_role;
