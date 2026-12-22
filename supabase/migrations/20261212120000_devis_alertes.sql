-- Lot 5 (partie Airtable) : KPI de priorité 1 sur les devis et les clients, alertes
-- sur le CA et les devis, journal et brief du matin. Chaque indicateur et chaque
-- règle d'alerte sont définis UNE fois ici (CLAUDE.md) ; le serveur ne fait que
-- mettre en forme et envoyer. Les alertes réutilisent les fonctions des lots 2 à 4
-- (synthese_semaine, ca_jour, comparaison_ca, ca_attribue) : aucun second calcul du CA.
--
-- Règles (docs/cadrage.md, §4) :
--   C13 vente (transaction Inscription ou Devis au montant > 0) : une seule
--       définition, ventes_attribuees, désormais utilisée par ventes_par_ligne ;
--   C16 taux de signature par cohorte de création, délai moyen ;
--   C17 clients 2025 pas encore réinscrits.
-- Alertes : cadrage §3, décisions de Déthié du 11/12/2026 (heures provisoires, Q22).
-- Toutes les fonctions sont SECURITY INVOKER (droits de l'appelant, RLS en place).

-- ---------------------------------------------------------------------------
-- Données brutes : clients et inscriptions (règle C17)
-- ---------------------------------------------------------------------------

-- Inscription : date au sens du rollup « 2025 - Total inscriptions » (champ lu dans
-- le filtre du rollup à l'exécution, jamais recopié), client lié, et « désinscrite »
-- (lien Airtable vers une désinscription non vide). Aucun nom, email ni RPPS.
alter table public.airtable_inscriptions
  add column date_inscription date,
  add column client_record_id text,
  add column desinscrite      boolean;

create index airtable_inscriptions_client_idx on public.airtable_inscriptions (client_record_id);

comment on column public.airtable_inscriptions.date_inscription is
  'Date de l''inscription au sens du filtre du rollup « 2025 - Total inscriptions » de Clients (champ lu à l''exécution).';

-- État de la règle C17 lu dans le schéma par la collecte : année de référence du
-- rollup (2025), ou « en_attente » avec le motif (lien ou filtre non vérifié).
-- Fail-closed : sans ligne « ok », aucune liste n'est rendue.
create table public.regle_reinscription (
  id              smallint primary key default 1,
  etat            text not null,
  motif           text,
  annee_reference integer,
  lue_le          timestamptz not null,
  constraint regle_reinscription_singleton check (id = 1),
  constraint regle_reinscription_etat_check check (etat in ('ok', 'en_attente')),
  constraint regle_reinscription_coherence check (
    (etat = 'ok' and annee_reference is not null and motif is null)
    or (etat = 'en_attente' and annee_reference is null and motif is not null)
  )
);

comment on table public.regle_reinscription is
  'Règle C17 telle que la collecte l''a vérifiée dans le schéma Airtable (filtre du rollup, liens). Une seule ligne.';

alter table public.regle_reinscription enable row level security;

-- Les tables Clients et Inscriptions sont relues en entier (dans leur filtre) à chaque
-- collecte : le rapprochement des ID les concerne aussi, avec le même garde-fou.
create or replace function public.rapprocher_ids(p_table text, p_ids text[]) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_existantes integer;
  v_a_supprimer integer;
  v_maximum integer;
begin
  if p_table not in ('airtable_transactions', 'airtable_devis', 'airtable_commerciaux', 'airtable_clients', 'airtable_inscriptions') then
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
-- Réglages des alertes (CLAUDE.md, « Où se règle quoi ») : en base, jamais en dur.
-- Heures provisoires (Q22, la directrice commerciale tranche) au format HHMM, heure de Paris.
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('heure_brief_matin', 900, 'heure (HHMM)', 'Heure du brief du matin, heure de Paris (provisoire, Q22)'),
  ('heure_alerte_mercredi', 2000, 'heure (HHMM)', 'Heure de l''alerte « équipe sous le seuil » du mercredi soir, heure de Paris (provisoire, Q22)'),
  ('seuil_alerte_mercredi_pct', 50, '%', 'Alerte du mercredi : CA de la semaine à date sous ce pourcentage de l''objectif d''équipe (cadrage §3)'),
  ('seuil_baisse_n1_pct', 20, '%', 'Alerte : CA de la semaine inférieur d''au moins ce pourcentage à la même semaine N-1 (cadrage §3)'),
  ('seuil_devis_jours', 7, 'jours', 'Alerte : devis non signé depuis plus de ce nombre de jours calendaires depuis sa création (cadrage §3)'),
  ('jours_sans_vente', 3, 'jours ouvrés', 'Alerte : ce nombre de jours ouvrés consécutifs terminés sans vente, par commercial (cadrage §3)'),
  ('delai_expiration_envoi_heures', 24, 'heures', 'Une alerte ou un brief non envoyé dans ce délai après son évaluation est « expiré » et ne part jamais (C19)');

alter table public.reglages
  add constraint reglages_heure_check check (
    unite <> 'heure (HHMM)' or (valeur = trunc(valeur) and valeur < 2400 and (trunc(valeur)::int % 100) < 60)
  ),
  add constraint reglages_pct_check check (unite <> '%' or valeur <= 100),
  add constraint reglages_jours_check check (unite not in ('jours', 'jours ouvrés') or (valeur = trunc(valeur) and valeur >= 1)),
  add constraint reglages_heures_check check (unite <> 'heures' or valeur > 0);

-- Valeur d'un réglage ; un réglage absent est une erreur visible (fail-closed).
create function public.reglage(p_cle text) returns numeric
  language plpgsql stable security invoker set search_path = ''
as $$
declare
  v numeric;
begin
  select r.valeur into v from public.reglages r where r.cle = p_cle;
  if v is null then
    raise exception 'réglage « % » absent de la table reglages', p_cle;
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Attribution : une seule implémentation du rapprochement par nom (D3, ADR-005)
-- ---------------------------------------------------------------------------

-- Commerciaux actifs à qui l'on peut rattacher un nom : nom normalisé (casse et
-- espaces, D3) porté par UN SEUL actif, périmètre affiché. Sert au CA (deal_closer)
-- et aux clients (« Propriétaire du contact », C17).
create function public.commerciaux_rattachables()
returns table (record_id text, cle text, bloc text, nom text)
  language sql stable security invoker set search_path = ''
as $$
  with actifs as (
    select c.record_id, public.normaliser_nom(c.hubspot_name) as cle, public.bloc_du_perimetre(c.perimetre) as bloc, c.hubspot_name
      from public.airtable_commerciaux c
     where c.statut = 'actif'
  ),
  cles_uniques as (
    select a.cle from actifs a where a.cle is not null group by a.cle having count(*) = 1
  )
  select a.record_id, a.cle, a.bloc, a.hubspot_name
    from actifs a join cles_uniques u on u.cle = a.cle
   where a.bloc is not null;
$$;

-- ca_attribue (lot 2) recâblée sur commerciaux_rattachables : même résultat.
create or replace function public.ca_attribue(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, date_ca date, montant_final numeric, commercial_record_id text, bloc text)
  language sql stable security invoker set search_path = ''
as $$
  select t.record_id, t.date_ca, t.montant_final, r.record_id,
         case
           when r.record_id is not null then r.bloc
           when public.normaliser_nom(t.deal_closer) is null and t.date_ca = p_aujourdhui then 'en_attente'
           else 'non_attribue'
         end
    from public.airtable_transactions t
    left join public.commerciaux_rattachables() r on r.cle = public.normaliser_nom(t.deal_closer)
   where t.date_ca between p_debut and p_fin;
$$;

-- ---------------------------------------------------------------------------
-- Ventes (C13) : une seule définition
-- ---------------------------------------------------------------------------

-- Chaque transaction attribuée de la période, marquée « vente » si elle est de type
-- Inscription ou Devis (code traduit de l'ID d'option) et de montant final > 0.
create function public.ventes_attribuees(p_debut date, p_fin date, p_aujourdhui date)
returns table (record_id text, date_ca date, montant_final numeric, commercial_record_id text, bloc text, vente boolean)
  language sql stable security invoker set search_path = ''
as $$
  select a.record_id, a.date_ca, a.montant_final, a.commercial_record_id, a.bloc,
         (t.type in ('inscription', 'devis') and coalesce(a.montant_final, 0) > 0)
    from public.ca_attribue(p_debut, p_fin, p_aujourdhui) a
    join public.airtable_transactions t on t.record_id = a.record_id;
$$;

-- ventes_par_ligne (lot 4) recâblée sur ventes_attribuees : même résultat.
create or replace function public.ventes_par_ligne(p_debut date, p_fin date, p_aujourdhui date)
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, perimetre text,
  ca numeric(12, 2), ca_week_end numeric(12, 2), nb_transactions integer,
  nb_ventes integer, panier_moyen numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with v as (
    select va.bloc, va.commercial_record_id, va.vente from public.ventes_attribuees(p_debut, p_fin, p_aujourdhui) va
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
-- Devis : attribution (une seule implémentation), en attente, signature (C16)
-- ---------------------------------------------------------------------------

-- Chaque devis avec son commercial (lien « Commercial », par ID d'enregistrement) et
-- son bloc : « Équipe - CA seulement » compte dans l'équipe (Q17, lecture du lot 3),
-- freelances à part, commercial absent, inactif ou hors dashboard → non attribué.
create function public.devis_attribues()
returns table (
  record_id text, statut text, cree_le timestamptz, date_signature date, montant_final numeric,
  commercial_record_id text, nom text, bloc text
)
  language sql stable security invoker set search_path = ''
as $$
  with personnes as (
    select c.record_id, c.hubspot_name, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null
  )
  select d.record_id, d.statut, d.cree_le, d.date_signature, d.montant_final,
         p.record_id, p.hubspot_name, coalesce(p.bloc, 'non_attribue')
    from public.airtable_devis d
    left join personnes p on p.record_id = d.commercial_record_id;
$$;

-- devis_jour (lot 3) recâblée sur devis_attribues : même résultat.
create or replace function public.devis_jour(p_jour date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text,
  devis_envoyes integer, montant_envoyes numeric(12, 2), devis_signes integer, montant_signes numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with bornes as (
    select j.jour,
           (j.jour::timestamp at time zone 'Europe/Paris') as debut,
           ((j.jour + 1)::timestamp at time zone 'Europe/Paris') as fin
      from (select coalesce(p_jour, public.aujourdhui_paris()) as jour) j
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_du_perimetre(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_du_perimetre(c.perimetre) is not null
  ),
  devis as (
    select d.montant_final, d.commercial_record_id, d.bloc,
           (d.cree_le >= b.debut and d.cree_le < b.fin) as envoye,
           (d.statut = 'signe' and d.date_signature = b.jour) as signe
      from public.devis_attribues() d
      cross join bornes b
     where (d.cree_le >= b.debut and d.cree_le < b.fin) or d.date_signature = b.jour
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_attribue', 30)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id as commercial_record_id, p.hubspot_name as nom,
           count(*) filter (where d.envoye)::int as envoyes,
           coalesce(sum(d.montant_final) filter (where d.envoye), 0) as m_envoyes,
           count(*) filter (where d.signe)::int as signes,
           coalesce(sum(d.montant_final) filter (where d.signe), 0) as m_signes,
           bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join devis d on d.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(*) filter (where d.envoye)::int,
           coalesce(sum(d.montant_final) filter (where d.envoye), 0),
           count(*) filter (where d.signe)::int,
           coalesce(sum(d.montant_final) filter (where d.signe), 0),
           bl.ordre + 5
      from blocs bl
      left join devis d on d.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select b.jour, l.bloc, l.ligne, l.commercial_record_id, l.nom, l.envoyes, l.m_envoyes::numeric(12, 2),
         l.signes, l.m_signes::numeric(12, 2), l.ordre
    from lignes l cross join bornes b
   order by l.ordre, l.nom;
$$;

-- Ancienneté d'un devis : jours ENTIERS écoulés depuis sa création (heure native
-- d'Airtable, UTC) jusqu'à p_maintenant. Le seuil d'alerte compare, lui, la durée
-- exacte (plus de 7 × 24 h).
create function public.anciennete_jours(p_cree_le timestamptz, p_maintenant timestamptz) returns integer
  language sql immutable security invoker set search_path = ''
as $$
  select floor(extract(epoch from (p_maintenant - p_cree_le)) / 86400)::int;
$$;

-- Devis en attente (statut Envoyé, lu par ID d'option) : nombre, montant (« Montant
-- final du devis »), ancienneté moyenne (une décimale, demi vers le haut) et maximale,
-- par commercial affiché (même à 0), par bloc, puis au total. Les devis sans statut
-- ne sont comptés nulle part (anomalies_devis).
create function public.devis_en_attente(p_maintenant timestamptz default now())
returns table (
  bloc text, ligne text, commercial_record_id text, nom text, nb_devis integer, montant numeric(12, 2),
  anciennete_moyenne_jours numeric(12, 1), anciennete_max_jours integer, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with d as (
    select a.commercial_record_id, a.bloc, a.montant_final, public.anciennete_jours(a.cree_le, p_maintenant) as anciennete
      from public.devis_attribues() a
     where a.statut = 'envoye'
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
           count(d.*)::int as n, coalesce(sum(d.montant_final), 0) as m, avg(d.anciennete) as moy, max(d.anciennete) as mx, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join d on d.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(d.*)::int, coalesce(sum(d.montant_final), 0), avg(d.anciennete), max(d.anciennete), bl.ordre + 5
      from blocs bl
      left join d on d.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null,
           count(*)::int, coalesce(sum(d.montant_final), 0), avg(d.anciennete), max(d.anciennete), 90
      from d
  )
  select l.bloc, l.ligne, l.record_id, l.nom, l.n, l.m::numeric(12, 2),
         (floor(l.moy * 10 + 0.5) / 10)::numeric(12, 1), l.mx, l.ordre
    from lignes l
   order by l.ordre, l.nom;
$$;

-- Liste des devis en attente, du plus ancien au plus récent : identifiants techniques,
-- montant et ancienneté seulement (aucune donnée du PS, ADR-006).
create function public.devis_en_attente_liste(p_maintenant timestamptz default now())
returns table (
  devis_record_id text, commercial_record_id text, nom text, bloc text, montant numeric(12, 2),
  cree_le timestamptz, anciennete_jours integer
)
  language sql stable security invoker set search_path = ''
as $$
  select a.record_id, a.commercial_record_id, a.nom, a.bloc, a.montant_final::numeric(12, 2), a.cree_le,
         public.anciennete_jours(a.cree_le, p_maintenant)
    from public.devis_attribues() a
   where a.statut = 'envoye'
   order by a.cree_le, a.record_id;
$$;

-- Anomalies de la table Devis, affichées à l'écran : sans statut (comptés nulle
-- part), signés sans date de signature (hors du délai moyen).
create function public.anomalies_devis()
returns table (motif text, nb integer)
  language sql stable security invoker set search_path = ''
as $$
  select 'sans_statut', (count(*) filter (where d.statut is null))::int from public.airtable_devis d
  union all
  select 'signe_sans_date', (count(*) filter (where d.statut = 'signe' and d.date_signature is null))::int from public.airtable_devis d;
$$;

-- C16 : taux de signature par cohorte de création et délai moyen de signature.
--   cohorte    = devis CRÉÉS dans la période (jour de Paris de l'heure de création
--                native), quel que soit leur statut actuel, sans statut exclus ;
--   taux       = signés ÷ créés, en %, une décimale, demi vers le haut ; aucun devis : null ;
--   délai      = date de signature − jour de création, jours calendaires, moyenne sur
--                les signés de la cohorte qui ont une date, une décimale, demi vers le haut ;
--   périodes   = « semaine » (lundi au dimanche contenant p_jour), « mois » (calendaire),
--                « 90_jours » (les 90 jours qui finissent p_jour, p_jour compris).
create function public.signature_devis(p_periode text, p_jour date default null, p_aujourdhui date default null)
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
  if p_periode = 'semaine' then
    v_debut := date_trunc('week', v_jour::timestamp)::date; v_fin := v_debut + 6;
  elsif p_periode = 'mois' then
    v_debut := date_trunc('month', v_jour::timestamp)::date; v_fin := (v_debut + interval '1 month')::date - 1;
  elsif p_periode = '90_jours' then
    v_debut := v_jour - 89; v_fin := v_jour;
  else
    raise exception 'signature_devis : période inconnue « % »', p_periode;
  end if;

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
-- Clients 2025 pas encore réinscrits (C17)
-- ---------------------------------------------------------------------------

-- Chaque client de l'année de référence (rollup strictement positif), son commercial
-- (« Propriétaire du contact » rapproché comme deal_closer, sinon « non rattaché »)
-- et s'il est réinscrit : au moins une inscription datée de l'année suivante dont le
-- lien vers les désinscriptions est vide. Vide si la règle n'est pas « ok ».
create function public.clients_reference()
returns table (client_record_id text, montant_reference numeric, commercial_record_id text, nom text, bloc text, reinscrit boolean)
  language sql stable security invoker set search_path = ''
as $$
  with r as (
    select rr.annee_reference from public.regle_reinscription rr where rr.etat = 'ok'
  )
  select c.record_id, c.total_inscriptions_2025, ra.record_id, ra.nom, coalesce(ra.bloc, 'non_rattache'),
         exists (
           select 1 from public.airtable_inscriptions i
            where i.client_record_id = c.record_id
              and i.desinscrite = false
              and i.date_inscription between make_date(r.annee_reference + 1, 1, 1) and make_date(r.annee_reference + 1, 12, 31)
         )
    from public.airtable_clients c
    cross join r
    left join public.commerciaux_rattachables() ra on ra.cle = public.normaliser_nom(c.proprietaire_contact)
   where c.total_inscriptions_2025 > 0;
$$;

-- Synthèse par commercial affiché (même à 0), par bloc (equipe, freelances,
-- non_rattache) et au total. Règle non vérifiée : une seule ligne, disponible = faux,
-- avec le motif (jamais une liste sur une règle devinée).
create function public.clients_a_reinscrire()
returns table (
  disponible boolean, motif text, annee_reference integer, bloc text, ligne text, commercial_record_id text, nom text,
  nb_clients integer, nb_reinscrits integer, nb_a_reinscrire integer, montant_reference numeric(12, 2), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with r as (
    select (select rr.etat = 'ok' from public.regle_reinscription rr) as ok,
           (select rr.motif from public.regle_reinscription rr) as motif,
           (select rr.annee_reference from public.regle_reinscription rr) as annee
  ),
  c as (
    select * from public.clients_reference()
  ),
  personnes as (
    select cm.record_id, cm.hubspot_name, public.bloc_du_perimetre(cm.perimetre) as bloc
      from public.airtable_commerciaux cm
     where cm.statut = 'actif' and public.bloc_du_perimetre(cm.perimetre) is not null
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20), ('non_rattache', 30)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id, p.hubspot_name as nom,
           count(c.*)::int as n, (count(*) filter (where c.reinscrit))::int as re,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0) as m, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join c on c.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           count(c.*)::int, (count(*) filter (where c.reinscrit))::int,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0), bl.ordre + 5
      from blocs bl
      left join c on c.bloc = bl.bloc
     group by bl.bloc, bl.ordre
    union all
    select 'total', 'total', null, null,
           count(*)::int, (count(*) filter (where c.reinscrit))::int,
           coalesce(sum(c.montant_reference) filter (where not c.reinscrit), 0), 90
      from c
  )
  select true, null::text, r.annee, l.bloc, l.ligne, l.record_id, l.nom, l.n, l.re, l.n - l.re, l.m::numeric(12, 2), l.ordre
    from lignes l cross join r
   where coalesce(r.ok, false)
  union all
  select false, coalesce(r.motif, 'règle de réinscription jamais vérifiée par la collecte Airtable'), null::int,
         null, null, null, null, 0, 0, 0, null::numeric(12, 2), 0
    from r
   where not coalesce(r.ok, false)
  order by 12, 7;
$$;

-- Liste d'action : clients de l'année de référence pas encore réinscrits. Identifiant
-- d'enregistrement Airtable et montant de référence SEULEMENT (ADR-006 : ni nom, ni
-- numéro, ni spécialité) ; l'écran en fait un lien vers la fiche Airtable.
create function public.clients_a_reinscrire_liste()
returns table (client_record_id text, commercial_record_id text, nom text, bloc text, montant_reference numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  select c.client_record_id, c.commercial_record_id, c.nom, c.bloc, c.montant_reference::numeric(12, 2)
    from public.clients_reference() c
   where not c.reinscrit
   order by case c.bloc when 'equipe' then 1 when 'freelances' then 2 else 3 end, c.nom, c.montant_reference desc, c.client_record_id;
$$;

-- ---------------------------------------------------------------------------
-- Journal des alertes et des briefs
-- ---------------------------------------------------------------------------

-- Une ligne par exécution du moteur d'alertes (route /api/alertes, chaque heure).
-- « bloquee » : données Airtable en retard, rien n'a été évalué (fail-closed).
create table public.alertes_executions (
  id           bigint generated always as identity primary key,
  debut        timestamptz not null,
  fin          timestamptz,
  statut       text not null default 'en_cours',
  bloquee      boolean not null default false,
  motifs       text[] not null default '{}',
  nb_creees    integer,
  nb_envoyees  integer,
  -- C19 : Slack était-il configuré au moment de l'évaluation ? Sinon rien de ce qui est
  -- évalué par cette exécution ne pourra jamais partir.
  slack_configure boolean not null default false,
  message      text,
  constraint alertes_executions_statut_check check (statut in ('en_cours', 'succes', 'echec', 'bloquee')),
  constraint alertes_executions_fin_check check ((statut = 'en_cours') = (fin is null)),
  constraint alertes_executions_echec_check check (statut <> 'echec' or message is not null)
);

-- Verrou : une seule exécution en cours, garanti par la base (comme collect_runs, lot 3).
create unique index alertes_executions_une_en_cours on public.alertes_executions ((true)) where statut = 'en_cours';

comment on table public.alertes_executions is
  'Une ligne par exécution du moteur d''alertes : statut, motifs (pourquoi rien n''a été évalué ou envoyé), comptes.';

-- Une ligne par évaluation d'une règle (déclenchée ou non) et par brief. La clé
-- (regle, cle) est UNIQUE : aucun doublon possible, même si le code se trompe.
--   brief_matin       cle = jour ;
--   equipe_mercredi   cle = lundi de la semaine (évaluée une fois, déclenchée ou non) ;
--   baisse_n1         cle = lundi de la semaine (au plus une par semaine) ;
--   devis_non_signe   cle = identifiant du devis (une seule par devis) ;
--   jours_sans_vente  cle = commercial:premier jour de la série (une seule par série).
-- valeurs : les chiffres AU MOMENT de l'évaluation, jamais réécrits (déclencheur).
create table public.alertes (
  id                   bigint generated by default as identity primary key,
  regle                text not null,
  cle                  text not null,
  periode_debut        date,
  periode_fin          date,
  commercial_record_id text,
  devis_record_id      text,
  declenchee           boolean not null,
  valeurs              jsonb not null,
  evaluee_le           timestamptz not null,
  execution_id         bigint references public.alertes_executions (id) on delete set null,
  brief_id             bigint references public.alertes (id) deferrable initially deferred,
  statut_envoi         text not null,
  envoi_essais         integer not null default 0,
  envoye_le            timestamptz,
  erreur_envoi         text,
  constraint alertes_regle_cle_key unique (regle, cle),
  constraint alertes_regle_check check (regle in ('brief_matin', 'equipe_mercredi', 'baisse_n1', 'devis_non_signe', 'jours_sans_vente')),
  constraint alertes_statut_check check (
    statut_envoi in ('a_envoyer', 'envoi_en_cours', 'envoye', 'echec', 'non_configure', 'dans_le_brief', 'sans_objet', 'etat_initial', 'expiree')
  ),
  constraint alertes_sans_objet_check check (declenchee or statut_envoi = 'sans_objet'),
  constraint alertes_brief_check check ((statut_envoi = 'dans_le_brief') = (brief_id is not null))
);

create index alertes_evaluee_le_idx on public.alertes (evaluee_le desc);

comment on table public.alertes is
  'Journal des alertes et des briefs : règle, période, valeurs au moment de l''évaluation, statut d''envoi. Unique par (regle, cle).';

-- Les valeurs du moment ne se réécrivent jamais : seul l'envoi (statut, essais,
-- heure, erreur) évolue. Une désinscription datée après coup ne change donc pas une
-- alerte déjà évaluée.
create function public.alertes_immuables() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if new.regle is distinct from old.regle or new.cle is distinct from old.cle
     or new.periode_debut is distinct from old.periode_debut or new.periode_fin is distinct from old.periode_fin
     or new.commercial_record_id is distinct from old.commercial_record_id
     or new.devis_record_id is distinct from old.devis_record_id
     or new.declenchee is distinct from old.declenchee or new.valeurs is distinct from old.valeurs
     or new.evaluee_le is distinct from old.evaluee_le or new.brief_id is distinct from old.brief_id then
    raise exception 'alerte % : les valeurs évaluées ne se modifient pas (journal)', old.id;
  end if;
  return new;
end;
$$;

create trigger alertes_immuables before update on public.alertes
  for each row execute function public.alertes_immuables();

alter table public.alertes_executions enable row level security;
alter table public.alertes enable row level security;

-- Ouvre une exécution ; refuse la seconde (verrou). Une exécution restée en cours plus
-- de 15 minutes (route coupée par Vercel) est close en échec, jamais effacée.
create function public.ouvrir_alertes(p_maintenant timestamptz, p_slack_configure boolean) returns bigint
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_id bigint;
  v_en_cours bigint;
begin
  update public.alertes_executions
     set statut = 'echec', fin = p_maintenant,
         message = 'exécution abandonnée : toujours en cours 15 minutes après son début (route interrompue avant sa clôture)'
   where statut = 'en_cours' and debut < p_maintenant - interval '15 minutes';
  begin
    insert into public.alertes_executions (debut, slack_configure) values (p_maintenant, coalesce(p_slack_configure, false)) returning id into v_id;
  exception when unique_violation then
    select e.id into v_en_cours from public.alertes_executions e where e.statut = 'en_cours';
    raise exception 'exécution des alertes déjà en cours (exécution %) : nouvelle exécution refusée', v_en_cours;
  end;
  return v_id;
end;
$$;

-- Clôt une exécution. Une exécution « succes » dont l'évaluation a été bloquée
-- (données en retard) est inscrite « bloquee ».
create function public.terminer_alertes(
  p_id bigint, p_statut text, p_message text, p_nb_envoyees integer, p_maintenant timestamptz default now()
) returns void
  language plpgsql security invoker set search_path = ''
as $$
begin
  if p_statut not in ('succes', 'echec') then
    raise exception 'alertes, exécution % : statut de fin invalide « % »', p_id, p_statut;
  end if;
  update public.alertes_executions
     set statut = case when p_statut = 'succes' and bloquee then 'bloquee' else p_statut end,
         fin = p_maintenant, message = p_message, nb_envoyees = p_nb_envoyees
   where id = p_id and statut = 'en_cours';
  if not found then
    raise exception 'alertes, exécution % introuvable ou déjà terminée', p_id;
  end if;
end;
$$;

-- Heure de Paris au format HHMM (ex. 20:00 → 2000), comparable aux réglages d'heure.
create function public.heure_paris_hhmm(p_instant timestamptz) returns integer
  language sql immutable security invoker set search_path = ''
as $$
  select (extract(hour from (p_instant at time zone 'Europe/Paris')) * 100
          + extract(minute from (p_instant at time zone 'Europe/Paris')))::int;
$$;

-- Horodatage ISO 8601 en UTC (« 2026-12-01T08:09:00Z »), indépendant du fuseau de la session.
create function public.iso_utc(p_instant timestamptz) returns text
  language sql immutable security invoker set search_path = ''
as $$
  select to_char(p_instant at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
$$;

-- ---------------------------------------------------------------------------
-- Évaluation des alertes (une seule implémentation de chaque règle)
-- ---------------------------------------------------------------------------

-- Évalue, à l'instant p_maintenant (horloge simulée dans les tests) :
--   0. fail-closed : si la dernière collecte Airtable réussie est absente ou plus
--      vieille que retard_collecte_heures (etat_collectes), RIEN n'est évalué ; le
--      motif est inscrit au journal de l'exécution ;
--   1. equipe_mercredi : le mercredi (jour de Paris, férié compris), à partir de
--      heure_alerte_mercredi, une fois par semaine : CA de l'équipe de la semaine à date,
--      aujourd'hui compris (synthese_semaine, lot 2) < seuil_alerte_mercredi_pct de
--      l'objectif. L'évaluation est inscrite déclenchée ou non ;
--   2. brief_matin : un jour ouvré (C6), à partir de heure_brief_matin, une fois par
--      jour (rattrapé dans la journée si l'heure a été manquée). Avec lui, et seulement
--      avec lui, les règles du matin, rattachées au brief :
--        baisse_n1        comparaison_ca('semaine_n1') de l'équipe (C15, jours ouvrés
--                         terminés) : CA ≤ référence × (1 − seuil) ; N-1 non disponible
--                         ou référence ≤ 0 : aucune alerte, motif au journal ;
--        devis_non_signe  devis Envoyé de l'équipe des 8 créé depuis PLUS de
--                         seuil_devis_jours × 24 h ;
--        jours_sans_vente commercial de l'équipe des 8 sans aucune vente (C13) sur les
--                         jours_sans_vente derniers jours ouvrés terminés ; la série
--                         commence au premier jour ouvré après sa dernière vente.
--      Le brief reprend : CA de la veille (ca_jour), semaine à date face à l'objectif,
--      reste à faire et projection (synthese_semaine, C11), comparaison à la semaine
--      précédente (comparaison_ca, C15), devis en attente (devis_en_attente) et les
--      alertes déclenchées du jour.
-- Équipe des 8 = bloc « equipe » (Équipe et Équipe - CA seulement) ; freelances et
-- non attribué exclus. Tout est inséré « on conflict do nothing » sur (regle, cle).
create function public.evaluer_alertes(p_execution bigint, p_maintenant timestamptz default now())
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
  if public.est_jour_ouvre(v_jour) and v_hhmm >= public.reglage('heure_brief_matin')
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
    with ouvres as (
      select o.jour from public.jours_ouvres(v_jour - 400, v_jour - 1) o
    ),
    derniers as (
      select o.jour from ouvres o order by o.jour desc limit v_nb_jours
    ),
    equipe as (
      select r.record_id, r.nom from public.commerciaux_rattachables() r where r.bloc = 'equipe'
    ),
    ventes as (
      select va.commercial_record_id, max(va.date_ca) as derniere
        from public.ventes_attribuees(v_jour - 400, v_jour - 1, v_jour) va
       where va.vente and va.bloc = 'equipe' and va.date_ca in (select o.jour from ouvres o)
       group by va.commercial_record_id
    ),
    series as (
      select e.record_id, e.nom, v.derniere,
             (select min(o.jour) from ouvres o where v.derniere is null or o.jour > v.derniere) as debut
        from equipe e
        left join ventes v on v.commercial_record_id = e.record_id
       where (select count(*) from derniers) = v_nb_jours
         and (v.derniere is null or v.derniere < (select min(d.jour) from derniers d))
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
    select jsonb_build_object(
             'jour', v_jour,
             'ca_veille', (select cj.ca from public.ca_jour(v_jour - 1, v_jour) cj where cj.bloc = 'equipe' and cj.ligne = 'total'),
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
  end if;

  update public.alertes_executions set motifs = v_motifs, nb_creees = v_creees where id = p_execution;
  return query select false, v_creees, v_motifs;
end;
$$;

-- ---------------------------------------------------------------------------
-- Envoi : prise en charge unique, compte rendu
-- ---------------------------------------------------------------------------

-- C19 : une alerte ou un brief « a_envoyer » ou « echec » qui n'est pas parti dans le délai
-- du réglage delai_expiration_envoi_heures après son évaluation passe « expiree » et ne
-- partira jamais (24 h pile : expirée). Rend le nombre de lignes expirées.
create function public.expirer_alertes(p_maintenant timestamptz) returns integer
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.alertes a
     set statut_envoi = 'expiree'
   where a.statut_envoi in ('a_envoyer', 'echec')
     and p_maintenant - a.evaluee_le >= make_interval(hours => public.reglage('delai_expiration_envoi_heures')::int);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Prend en charge les messages à envoyer : briefs et alertes déclenchées HORS brief
-- (celles du matin partent dans le brief), à envoyer ou en échec (3 essais au plus).
-- Expire d'abord ce qui a dépassé le délai (C19). Seules les lignes évaluées avec Slack
-- configuré sont « a_envoyer » (les autres naissent « non_configure ») : aucun rattrapage
-- au branchement de Slack. Passées « envoi_en_cours » dans la même instruction : une
-- seconde exécution ne les reprend pas. Un envoi interrompu reste « envoi_en_cours »
-- (jamais renvoyé : au plus une fois).
create function public.alertes_a_envoyer(p_maintenant timestamptz)
returns table (id bigint, regle text, cle text, periode_debut date, periode_fin date, commercial_record_id text, valeurs jsonb, evaluee_le timestamptz)
  language plpgsql volatile security invoker set search_path = ''
as $$
begin
  perform public.expirer_alertes(p_maintenant);
  return query
  update public.alertes a
     set statut_envoi = 'envoi_en_cours', envoi_essais = a.envoi_essais + 1
   where a.id in (
     select x.id from public.alertes x
      where x.declenchee and x.brief_id is null
        and (x.statut_envoi = 'a_envoyer' or (x.statut_envoi = 'echec' and x.envoi_essais < 3))
      order by x.id
        for update skip locked
   )
  returning a.id, a.regle, a.cle, a.periode_debut, a.periode_fin, a.commercial_record_id, a.valeurs, a.evaluee_le;
end;
$$;

-- Compte rendu d'un envoi pris en charge : envoye ou echec (message sans secret). Sans
-- Slack, rien n'est pris en charge : les lignes naissent « non_configure » (C19).
create function public.marquer_envoi(p_id bigint, p_statut text, p_erreur text, p_maintenant timestamptz default now()) returns void
  language plpgsql security invoker set search_path = ''
as $$
begin
  if p_statut is null or p_statut not in ('envoye', 'echec') then
    raise exception 'marquer_envoi(%) : statut d''envoi invalide « % »', p_id, p_statut;
  end if;
  update public.alertes
     set statut_envoi = p_statut,
         envoye_le = case when p_statut = 'envoye' then p_maintenant end,
         erreur_envoi = p_erreur
   where id = p_id and statut_envoi = 'envoi_en_cours';
  if not found then
    raise exception 'marquer_envoi(%) : alerte introuvable ou pas en cours d''envoi', p_id;
  end if;
end;
$$;

-- Journal affiché dans la page Alertes : les alertes et briefs des p_jours derniers
-- jours ; une alerte du matin prend le statut d'envoi de son brief.
create function public.journal_alertes(p_jours integer default 30, p_maintenant timestamptz default now())
returns table (
  id bigint, regle text, cle text, periode_debut date, periode_fin date, commercial_record_id text, devis_record_id text,
  declenchee boolean, valeurs jsonb, evaluee_le timestamptz, statut_envoi text, statut_effectif text,
  envoye_le timestamptz, erreur_envoi text, brief_id bigint
)
  language sql stable security invoker set search_path = ''
as $$
  select a.id, a.regle, a.cle, a.periode_debut, a.periode_fin, a.commercial_record_id, a.devis_record_id, a.declenchee,
         a.valeurs, a.evaluee_le, a.statut_envoi, coalesce(b.statut_envoi, a.statut_envoi),
         coalesce(b.envoye_le, a.envoye_le), coalesce(b.erreur_envoi, a.erreur_envoi), a.brief_id
    from public.alertes a
    left join public.alertes b on b.id = a.brief_id
   where a.evaluee_le > p_maintenant - make_interval(days => p_jours)
   order by a.evaluee_le desc, a.id desc;
$$;

-- Dernières exécutions du moteur, pour la page Alertes (motifs de blocage compris).
create function public.executions_alertes(p_nombre integer default 24)
returns table (id bigint, debut timestamptz, fin timestamptz, statut text, motifs text[], nb_creees integer, nb_envoyees integer, message text)
  language sql stable security invoker set search_path = ''
as $$
  select e.id, e.debut, e.fin, e.statut, e.motifs, e.nb_creees, e.nb_envoyees, e.message
    from public.alertes_executions e
   order by e.id desc
   limit p_nombre;
$$;

-- Réglages affichés dans la page Alertes (modification par la directrice commerciale au lot 7).
create function public.reglages_alertes()
returns table (cle text, valeur numeric, unite text, libelle text)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle from public.reglages r
   where r.cle in ('heure_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct', 'seuil_baisse_n1_pct',
                   'seuil_devis_jours', 'jours_sans_vente', 'delai_expiration_envoi_heures', 'objectif_equipe_hebdo', 'retard_collecte_heures')
   order by r.cle;
$$;

-- ---------------------------------------------------------------------------
-- Planification : une tâche horaire à la minute 10 (après la collecte Airtable de la
-- minute 0), qui appelle POST /api/alertes. Même lecture des secrets Vault que la
-- collecte (ADR-003) ; aucun secret ni adresse ici.
-- ---------------------------------------------------------------------------

create or replace function public.declencher_alertes() returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'collecte_url_base';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'declencher_alertes : secret Vault collecte_url_base ou cron_secret absent';
  end if;

  return net.http_post(
    url := rtrim(v_url, '/') || '/api/alertes',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 300000
  );
end;
$$;

-- Seul le propriétaire (postgres, qui exécute les tâches pg_cron) peut l'appeler.
revoke all on function public.declencher_alertes() from public, anon, authenticated, service_role;

select cron.schedule('alertes', '10 * * * *', $$select public.declencher_alertes()$$);

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique, tout passe par le serveur (service_role)
-- ---------------------------------------------------------------------------

revoke all on public.regle_reinscription, public.alertes, public.alertes_executions from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on function public.declencher_alertes() from service_role;

grant select, insert, update on public.regle_reinscription to service_role;
grant select, insert, update, delete on public.airtable_clients, public.airtable_inscriptions to service_role;
-- Les fonctions sont SECURITY INVOKER : le serveur écrit le journal par elles, donc avec ses droits.
grant select, insert, update on public.alertes, public.alertes_executions to service_role;
grant usage on sequence public.alertes_id_seq to service_role;
grant execute on function
  public.rapprocher_ids(text, text[]),
  public.reglage(text),
  public.commerciaux_rattachables(),
  public.ca_attribue(date, date, date),
  public.ventes_attribuees(date, date, date),
  public.ventes_par_ligne(date, date, date),
  public.devis_attribues(),
  public.devis_jour(date),
  public.anciennete_jours(timestamptz, timestamptz),
  public.devis_en_attente(timestamptz),
  public.devis_en_attente_liste(timestamptz),
  public.anomalies_devis(),
  public.signature_devis(text, date, date),
  public.clients_reference(),
  public.clients_a_reinscrire(),
  public.clients_a_reinscrire_liste(),
  public.ouvrir_alertes(timestamptz, boolean),
  public.expirer_alertes(timestamptz),
  public.terminer_alertes(bigint, text, text, integer, timestamptz),
  public.heure_paris_hhmm(timestamptz),
  public.iso_utc(timestamptz),
  public.evaluer_alertes(bigint, timestamptz),
  public.alertes_a_envoyer(timestamptz),
  public.marquer_envoi(bigint, text, text, timestamptz),
  public.journal_alertes(integer, timestamptz),
  public.executions_alertes(integer),
  public.reglages_alertes()
to service_role;
