-- Lot 9.9 : objectif mensuel total, un montant par mois pour le CA total (toutes les ventes, C61, C62).
--
-- Mêmes règles que l'objectif de l'équipe, appliquées au total. Le brief, les alertes, les seuils et tout
-- ce qui est calculé sur l'équipe ne changent pas (tests/base/objectif-total.test.ts compare la base avant
-- et après). Deux fonctions existantes sont modifiées, celles de l'écran Réglages : enregistrer_reglages_ecran
-- (une partie de plus) et journal_reglages (un libellé de plus). Aucune alerte ne lit l'objectif total.

-- ---------------------------------------------------------------------------
-- Saisie et journal
-- ---------------------------------------------------------------------------

create table public.objectifs_totaux (
  mois       date primary key,
  montant    numeric(12, 2) not null,
  modifie_le timestamptz not null default now(),
  constraint objectifs_totaux_mois_check check (mois = date_trunc('month', mois::timestamp)::date),
  constraint objectifs_totaux_montant_check check (montant > 0)
);

comment on table public.objectifs_totaux is
  'Objectif mensuel du CA total, toutes les ventes (C62), saisi dans les Réglages et journalisé dans reglages_journal.';

alter table public.objectifs_totaux enable row level security;

-- Le journal accepte un objet de plus ; les autres cas sont repris tels quels.
alter table public.reglages_journal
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
    or (objet = 'objectif_total' and cle = 'objectif_total' and ancienne_valeur is null and nouvelle_valeur is null
       and action in ('ajout', 'modification', 'suppression') and commercial_record_id is null
       and (objectif_avant is null) = (action = 'ajout') and (objectif_apres is null) = (action = 'suppression')
       and absence_id is null and absence_avant is null and absence_apres is null
       and journee_id is null and journee_avant is null and journee_apres is null)
  );

create function public.journaliser_objectif_total() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.reglages_journal (cle, objet, action, objectif_avant, objectif_apres, auteur)
  values ('objectif_total', 'objectif_total',
          case tg_op when 'INSERT' then 'ajout' when 'UPDATE' then 'modification' else 'suppression' end,
          case when tg_op <> 'INSERT' then jsonb_build_object('mois', old.mois, 'montant', old.montant) end,
          case when tg_op <> 'DELETE' then jsonb_build_object('mois', new.mois, 'montant', new.montant) end,
          coalesce(nullif(btrim(current_setting('pilotage.auteur_reglage', true)), ''), 'SQL : ' || session_user));
  return null;
end;
$$;

create trigger objectifs_totaux_journalises_ajout_suppression after insert or delete on public.objectifs_totaux
  for each row execute function public.journaliser_objectif_total();
create trigger objectifs_totaux_journalises_modification after update on public.objectifs_totaux
  for each row when ((old.mois, old.montant) is distinct from (new.mois, new.montant))
  execute function public.journaliser_objectif_total();

create function public.enregistrer_objectif_total(p_auteur text, p_mois date, p_montant numeric) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_objectif(p_auteur);
  insert into public.objectifs_totaux as o (mois, montant) values (p_mois, p_montant)
  on conflict (mois) do update set montant = excluded.montant, modifie_le = now()
   where o.montant is distinct from excluded.montant;
end;
$$;

create function public.supprimer_objectif_total(p_auteur text, p_mois date) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_objectif(p_auteur);
  delete from public.objectifs_totaux o where o.mois = p_mois;
  if not found then
    raise exception 'objectif mensuel total de % introuvable : rien n''a été supprimé', p_mois using errcode = 'no_data_found';
  end if;
end;
$$;

-- Objectifs saisis depuis un mois donné ; un mois absent n'est pas saisi.
create function public.liste_objectifs_totaux(p_depuis date)
returns table (mois date, montant numeric(12, 2))
  language sql stable security invoker set search_path = ''
as $$
  select o.mois, o.montant from public.objectifs_totaux o where o.mois >= p_depuis order by o.mois;
$$;

-- Définition du lot 9.2a, plus le libellé du nouvel objet.
create or replace function public.journal_reglages(p_limite integer)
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
                      when 'objectif_total' then 'Objectif mensuel total'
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

-- Définition du lot 9.4a, plus la partie objectifs_totaux : [{ mois, montant }], montant null : objectif retiré.
create or replace function public.enregistrer_reglages_ecran(p_auteur text, p_modifications jsonb) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  v_inconnue text;
  m          jsonb;
begin
  if p_auteur is null or length(btrim(p_auteur)) = 0 then
    raise exception 'enregistrer_reglages_ecran : auteur absent' using errcode = 'invalid_parameter_value';
  end if;
  if p_modifications is null or jsonb_typeof(p_modifications) <> 'object' then
    raise exception 'enregistrer_reglages_ecran : objet attendu' using errcode = 'invalid_parameter_value';
  end if;
  select k into v_inconnue from jsonb_object_keys(p_modifications) k where k not in ('reglages', 'objectifs', 'objectifs_totaux', 'absences', 'journees') limit 1;
  if v_inconnue is not null then
    raise exception 'enregistrer_reglages_ecran : partie inconnue « % »', v_inconnue using errcode = 'invalid_parameter_value';
  end if;

  if p_modifications ? 'reglages' then
    perform * from public.modifier_reglages(p_auteur, p_modifications -> 'reglages');
  end if;

  for m in select e from jsonb_array_elements(coalesce(p_modifications -> 'objectifs', '[]'::jsonb)) e loop
    if not m ? 'montant' then
      raise exception 'enregistrer_reglages_ecran : montant attendu pour l''objectif de %', m ->> 'commercial' using errcode = 'invalid_parameter_value';
    end if;
    if m ->> 'montant' is null then
      perform public.supprimer_objectif(p_auteur, m ->> 'commercial', (m ->> 'mois')::date);
    else
      perform public.enregistrer_objectif(p_auteur, m ->> 'commercial', (m ->> 'mois')::date, (m ->> 'montant')::numeric);
    end if;
  end loop;

  for m in select e from jsonb_array_elements(coalesce(p_modifications -> 'objectifs_totaux', '[]'::jsonb)) e loop
    if not m ? 'montant' then
      raise exception 'enregistrer_reglages_ecran : montant attendu pour l''objectif mensuel total de %', m ->> 'mois' using errcode = 'invalid_parameter_value';
    end if;
    if m ->> 'montant' is null then
      perform public.supprimer_objectif_total(p_auteur, (m ->> 'mois')::date);
    else
      perform public.enregistrer_objectif_total(p_auteur, (m ->> 'mois')::date, (m ->> 'montant')::numeric);
    end if;
  end loop;

  -- Suppressions, puis modifications, puis ajouts : une absence ou une journée peut en remplacer une autre.
  for m in
    select t.e from jsonb_array_elements(coalesce(p_modifications -> 'absences', '[]'::jsonb)) with ordinality t(e, rang)
     order by case when (t.e ->> 'supprimer')::boolean then 0 when t.e ->> 'id' is not null then 1 else 2 end, t.rang
  loop
    if (m ->> 'supprimer')::boolean then
      perform public.supprimer_absence(p_auteur, (m ->> 'id')::bigint);
    elsif m ->> 'id' is not null then
      perform public.modifier_absence(p_auteur, (m ->> 'id')::bigint, (m ->> 'du')::date, (m ->> 'au')::date);
    else
      perform public.ajouter_absence(p_auteur, m ->> 'commercial', (m ->> 'du')::date, (m ->> 'au')::date);
    end if;
  end loop;

  for m in
    select t.e from jsonb_array_elements(coalesce(p_modifications -> 'journees', '[]'::jsonb)) with ordinality t(e, rang)
     order by case when (t.e ->> 'supprimer')::boolean then 0 when t.e ->> 'id' is not null then 1 else 2 end, t.rang
  loop
    if (m ->> 'supprimer')::boolean then
      perform public.supprimer_journee_speciale(p_auteur, (m ->> 'id')::bigint);
    elsif m ->> 'id' is not null then
      perform public.modifier_journee_speciale(p_auteur, (m ->> 'id')::bigint, (m ->> 'jour')::date, m ->> 'libelle');
    else
      perform public.ajouter_journee_speciale(p_auteur, (m ->> 'jour')::date, m ->> 'libelle');
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Objectif total d'une période
-- ---------------------------------------------------------------------------

-- Mois : le montant saisi. Semaine (décision de Déthié du 30/12/2026) : le quart de l'objectif du mois ; à
-- cheval sur deux mois, chaque mois compte pour ses jours ouvrés dans la semaine, comme objectifs_periode.
-- Un seul arrondi, au centime. Un mois sans jour ouvré dans la période ne compte pas ; un mois utile non
-- saisi : null, jamais un objectif partiel, et mois_sans_objectif donne le premier à saisir.
create function public.objectif_total_periode(p_periode text, p_debut date, p_fin date)
returns table (objectif numeric(12, 2), mois_sans_objectif date)
  language sql stable security invoker set search_path = ''
as $$
  with parts as (
    select date_trunc('month', o.jour::timestamp)::date as mois, count(*)::int as part
      from public.jours_ouvres(p_debut, p_fin) o group by 1
  )
  select case when count(*) > 0 and count(o.montant) = count(*)
              then (floor(sum(o.montant * 100 * p.part) / (case p_periode when 'semaine' then 4 else 1 end * sum(p.part)) + 0.5) / 100)::numeric(12, 2) end,
         min(p.mois) filter (where o.montant is null)
    from parts p left join public.objectifs_totaux o on o.mois = p.mois;
$$;

-- ---------------------------------------------------------------------------
-- Avancement du total : les colonnes et les règles d'avancement_equipe (C11, C12, C28), plus le statut (C37)
-- ---------------------------------------------------------------------------

-- Toutes les ventes entrent dans le total, attribuées ou non : lues directement, sans rattachement.
create function public.avancement_total(p_periode text, p_jour date default null, p_aujourdhui date default null)
returns table (
  periode text, debut date, fin date, aujourdhui date, ca numeric(12, 2), objectif numeric(12, 2),
  atteint_pct numeric(12, 1), reste_a_faire numeric(12, 2), depassement numeric(12, 2),
  jours_ouvres integer, jours_ouvres_ecoules integer, jours_ouvres_restants integer, jours_ouvres_apres integer,
  repere_pct numeric(12, 1), repere_montant numeric(12, 2), projection numeric(12, 2), projection_disponible_le date,
  avance numeric(12, 2), manque_par_jour numeric(12, 2), dernier_jour_ouvre date, feries jsonb,
  statut text, mois_sans_objectif date
)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_periode is null or p_periode not in ('semaine', 'mois') then
    raise exception 'avancement_total : période inconnue « % »', p_periode;
  end if;
  return query
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  d as (
    select date_trunc(case p_periode when 'semaine' then 'week' else 'month' end, coalesce(p_jour, p.auj)::timestamp)::date as debut, p.auj from p
  ),
  b as (
    select d.debut, case p_periode when 'semaine' then d.debut + 6 else (d.debut + interval '1 month')::date - 1 end as fin, d.auj from d
  ),
  jours as (
    select count(*)::int as n, count(*) filter (where o.jour < b.auj)::int as termines, count(*) filter (where o.jour >= b.auj)::int as restants,
           min(o.jour) as premier, max(o.jour) as dernier
      from b cross join lateral public.jours_ouvres(b.debut, b.fin) o
  ),
  ventes as (
    select coalesce(sum(t.montant_final), 0) as ca,
           coalesce(sum((t.montant_final * 100)::bigint) filter (where t.date_ca < b.auj), 0)::bigint as c_termines,
           coalesce(sum((t.montant_final * 100)::bigint) filter (where t.date_ca < b.auj and public.est_jour_ouvre(t.date_ca)), 0)::bigint as c_ouvres
      from b left join public.airtable_transactions t on t.date_ca between b.debut and b.fin
  ),
  j as (
    select b.debut, b.fin, b.auj, v.ca, o.objectif as but, o.mois_sans_objectif as manquant, jo.n, jo.termines, jo.restants, jo.premier, jo.dernier,
           (public.est_jour_ouvre(b.auj) and b.auj between b.debut and b.fin)::int as du_jour,
           case when jo.termines > 0
                then ((v.c_termines + floor(v.c_ouvres::numeric * jo.restants / jo.termines + 0.5)) / 100)::numeric(12, 2) end as fin_prevue
      from b cross join jours jo cross join ventes v cross join lateral public.objectif_total_periode(p_periode, b.debut, b.fin) o
  )
  select p_periode, j.debut, j.fin, j.auj, j.ca::numeric(12, 2), j.but,
         public.pourcentage_1(j.ca, j.but), case when j.but is not null then greatest(j.but - j.ca, 0) end::numeric(12, 2),
         case when j.but is not null then greatest(j.ca - j.but, 0) end::numeric(12, 2),
         j.n, j.termines + j.du_jour, j.restants, j.restants - j.du_jour,
         public.pourcentage_1(j.termines + j.du_jour, j.n),
         case when j.n > 0 then (floor(j.but * 100 * (j.termines + j.du_jour) / j.n + 0.5) / 100)::numeric(12, 2) end,
         j.fin_prevue, j.premier + 1,
         (j.fin_prevue - j.but)::numeric(12, 2),
         case when j.restants - j.du_jour > 0 and j.but > j.ca
              then (floor((j.but - j.ca) * 100 / (j.restants - j.du_jour) + 0.5) / 100)::numeric(12, 2) end,
         j.dernier,
         coalesce((select jsonb_agg(jsonb_build_object('jour', f.jour, 'libelle', f.libelle) order by f.jour)
                     from generate_series(extract(year from j.debut)::int, extract(year from j.fin)::int) a(annee)
                     cross join lateral public.jours_feries(a.annee) f
                    where f.jour between j.debut and j.fin and extract(isodow from f.jour) <= 5), '[]'::jsonb),
         public.statut_objectif(j.ca, j.but, j.termines + j.du_jour, j.termines, j.n, j.fin < j.auj), j.manquant
    from j;
end;
$$;

-- ---------------------------------------------------------------------------
-- Courbes
-- ---------------------------------------------------------------------------

-- Lignes de courbe_mois (C36) telles quelles, plus le total de chaque jour, son rythme (objectif total de la
-- semaine ÷ jours ouvrés de cette semaine) et son jour de l'an dernier. Un jour à venir sans vente : null.
create function public.courbe_mois_avec_total(p_jour date default null, p_aujourdhui date default null)
returns table (
  jour date, etat text, ouvre boolean, ferie text, journee_speciale text, week_end boolean, ca_equipe numeric(12, 2),
  rang integer, rythme numeric(12, 2), decroche boolean, n1_disponible boolean, jour_n1 date, ca_n1 numeric(12, 2),
  ca_total numeric(12, 2), rythme_total numeric(12, 2), ca_n1_total numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  with c as materialized (
    select x.*, date_trunc('week', x.jour::timestamp)::date as lundi from public.courbe_mois(p_jour, p_aujourdhui) x
  ),
  ventes as materialized (
    select t.date_ca, sum(t.montant_final) as somme
      from public.airtable_transactions t
     where t.date_ca between (select least(min(c.jour), min(c.jour_n1)) from c) and (select max(c.jour) from c)
     group by t.date_ca
  ),
  semaines as (
    select s.lundi, o.objectif / nullif((select count(*) from public.jours_ouvres(s.lundi, s.lundi + 6)), 0) as rythme
      from (select distinct c.lundi from c) s cross join lateral public.objectif_total_periode('semaine', s.lundi, s.lundi + 6) o
  )
  select c.jour, c.etat, c.ouvre, c.ferie, c.journee_speciale, c.week_end, c.ca_equipe, c.rang, c.rythme, c.decroche, c.n1_disponible, c.jour_n1, c.ca_n1,
         case when c.etat <> 'a_venir' then coalesce(v.somme, 0) else v.somme end::numeric(12, 2),
         case when c.ouvre then (floor(s.rythme * 100 + 0.5) / 100)::numeric(12, 2) end,
         case when c.jour_n1 is not null then coalesce(n.somme, 0) end::numeric(12, 2)
    from c
    join semaines s on s.lundi = c.lundi
    left join ventes v on v.date_ca = c.jour
    left join ventes n on n.date_ca = c.jour_n1
   order by c.jour;
$$;

-- Les semaines de historique_hebdo (C39), avec toutes les ventes. objectif : celui de chaque semaine, d'après
-- les mois saisis ; null si un mois utile ne l'est pas.
create function public.historique_hebdo_total(p_aujourdhui date default null)
returns table (
  lundi date, en_cours boolean, disponible boolean, n1_disponible boolean, ca numeric(12, 2), ca_n1 numeric(12, 2), objectif numeric(12, 2)
)
  language sql stable security invoker set search_path = ''
as $$
  with s as materialized (
    select h.lundi, h.en_cours, h.disponible, h.lundi_n1, h.n1_disponible
      from public.historique_hebdo(p_aujourdhui) h where h.bloc = 'equipe' and h.ligne = 'total'
  ),
  ventes as materialized (
    select date_trunc('week', t.date_ca::timestamp)::date as lundi, sum(t.montant_final) as somme
      from public.airtable_transactions t
     where t.date_ca >= (select least(min(s.lundi), min(s.lundi_n1)) from s)
     group by 1
  )
  select s.lundi, s.en_cours, s.disponible, s.n1_disponible,
         case when s.disponible then coalesce(v.somme, 0) end::numeric(12, 2),
         case when s.n1_disponible then coalesce(n.somme, 0) end::numeric(12, 2),
         o.objectif
    from s
    cross join lateral public.objectif_total_periode('semaine', s.lundi, s.lundi + 6) o
    left join ventes v on v.lundi = s.lundi
    left join ventes n on n.lundi = s.lundi_n1
   order by s.lundi;
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique. Le serveur lit ; il n'écrit que par enregistrer_reglages_ecran.
-- ---------------------------------------------------------------------------

revoke all on public.objectifs_totaux from public, anon, authenticated, service_role;
grant select on public.objectifs_totaux to service_role;

revoke all on function
  public.journaliser_objectif_total(), public.enregistrer_objectif_total(text, date, numeric), public.supprimer_objectif_total(text, date),
  public.liste_objectifs_totaux(date), public.objectif_total_periode(text, date, date), public.avancement_total(text, date, date),
  public.courbe_mois_avec_total(date, date), public.historique_hebdo_total(date)
from public, anon, authenticated, service_role;

grant execute on function
  public.liste_objectifs_totaux(date), public.objectif_total_periode(text, date, date), public.avancement_total(text, date, date),
  public.courbe_mois_avec_total(date, date), public.historique_hebdo_total(date)
to service_role;
