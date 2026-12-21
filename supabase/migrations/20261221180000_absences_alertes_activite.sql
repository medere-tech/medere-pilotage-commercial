-- Lot 8 bis (21/12/2026) : absences des commerciaux (C27, décision de Déthié du 21/12/2026)
-- et alertes d'activité « premier appel après l'heure limite » et « activité du jour en
-- baisse » (C18 amendée). Chaque règle est définie UNE fois ici (CLAUDE.md) ; le serveur ne
-- fait que mettre en forme et envoyer, avec le brief du matin (jamais de message séparé).
--
-- A. Absences : table absences (commercial, du, au, dates incluses, jours entiers), écrite
--    par trois fonctions security definer (ajout, modification, suppression), chacune
--    journalisée dans le journal immuable du lot 7 (reglages_journal, étendu : objet
--    « absence »). Validation en base identique à celle du serveur : au >= du, pas de
--    chevauchement pour un même commercial, commercial actif hors « Hors dashboard ».
--    Effets d'un jour d'absence : aucune alerte d'appels ni ligne « sans appel » ce jour-là
--    (« En congé » dans le brief) ; jour exclu des moyennes d'activité de la semaine et de
--    la moyenne de l'alerte C ; jour non compté dans la série de l'alerte C18 (d), qui porte
--    sur un commercial (jours_sans_vente, lot 6). La vue détaillée des jours sans vente, le
--    CA, les appels du jour, la conversion et les objectifs ne changent pas.
-- B. premier_appel_tardif : premier appel sortant du dernier jour ouvré (C21) strictement
--    après l'heure limite (réglage, 11:00), heure de Paris, à la seconde.
-- C. activite_en_baisse : appels passés du dernier jour ouvré <= moyenne × (1 − seuil)
--    (réglage, 30 %), moyenne sur les jours ouvrés (C6) des 28 jours calendaires précédents,
--    sans les jours d'absence ni les jours sans appel ; moins de jours retenus que le
--    minimum (réglage, 5) : non évaluée, motif au journal.
--    B et C : bloc Équipe seulement (C7, C8) ; appels lus par activite_jour (l'écran
--    quotidien), jour évalué comme historique : si la définition des appels passés change,
--    les alertes suivent. Fail-closed : collecte Aircall ou Flunter en retard → aucune
--    alerte d'appels, motif au journal ; le brief du CA, lui, garde sa propre règle (Airtable).

-- ---------------------------------------------------------------------------
-- Réglages (CLAUDE.md, « Où se règle quoi ») : modifiables à l'écran, journalisés.
-- ---------------------------------------------------------------------------

insert into public.reglages (cle, valeur, unite, libelle) values
  ('heure_limite_premier_appel', 1100, 'heure (HHMM)',
   'Alerte : premier appel sortant du dernier jour ouvré strictement après cette heure, heure de Paris (C18 amendée)'),
  ('seuil_baisse_activite_pct', 30, '%',
   'Alerte : appels passés du dernier jour ouvré inférieurs d''au moins ce pourcentage à la moyenne du commercial sur 28 jours (C18 amendée)'),
  ('jours_min_moyenne_activite', 5, 'jours ouvrés',
   'Alerte « activité en baisse » : nombre minimum de jours retenus sur les 28 jours précédents pour l''évaluer (C18 amendée)');

-- ---------------------------------------------------------------------------
-- A. Absences
-- ---------------------------------------------------------------------------

-- Pas de clé étrangère vers airtable_commerciaux : la collecte Airtable rapproche cette
-- table (rapprocher_ids) et une absence passée doit survivre au départ d'un commercial.
create table public.absences (
  id                   bigint generated always as identity primary key,
  commercial_record_id text not null check (length(btrim(commercial_record_id)) > 0),
  du                   date not null,
  au                   date not null,
  cree_le              timestamptz not null default now(),
  modifie_le           timestamptz not null default now(),
  constraint absences_dates_check check (au >= du)
);

create index absences_commercial_idx on public.absences (commercial_record_id, du);

comment on table public.absences is
  'Absences des commerciaux (C27), dates incluses, jours entiers, saisies à l''écran des réglages. Journalisées dans reglages_journal.';

alter table public.absences enable row level security;

-- Pas de chevauchement pour un même commercial (bornes incluses). Un déclencheur plutôt
-- qu'une contrainte d'exclusion, qui demanderait l'extension btree_gist. Le verrou
-- consultatif par commercial sérialise deux saisies simultanées du même commercial.
create function public.verifier_absence() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_autre record;
begin
  perform pg_advisory_xact_lock(hashtext('absences:' || new.commercial_record_id));
  select a.id, a.du, a.au into v_autre
    from public.absences a
   where a.commercial_record_id = new.commercial_record_id and a.id <> new.id
     and a.du <= new.au and new.du <= a.au
   order by a.du
   limit 1;
  if found then
    raise exception 'absences_chevauchement : l''absence du % au % chevauche celle du % au % (absence %) du même commercial (%)',
      new.du, new.au, v_autre.du, v_autre.au, v_autre.id, new.commercial_record_id
      using errcode = 'exclusion_violation';
  end if;
  return new;
end;
$$;

create trigger absences_sans_chevauchement before insert or update of commercial_record_id, du, au on public.absences
  for each row execute function public.verifier_absence();

-- Journal immuable du lot 7, étendu aux absences. Les lignes existantes restent des
-- réglages (objet par défaut) ; une ligne d'absence n'a pas de valeur numérique mais
-- l'absence avant et après (commercial, du, au).
alter table public.reglages_journal
  alter column ancienne_valeur drop not null,
  alter column nouvelle_valeur drop not null,
  add column objet text not null default 'reglage',
  add column action text,
  add column absence_id bigint,
  add column commercial_record_id text,
  add column absence_avant jsonb,
  add column absence_apres jsonb,
  add constraint reglages_journal_objet_check check (
    (objet = 'reglage' and ancienne_valeur is not null and nouvelle_valeur is not null and action is null
       and absence_id is null and commercial_record_id is null and absence_avant is null and absence_apres is null)
    or (objet = 'absence' and cle = 'absence' and ancienne_valeur is null and nouvelle_valeur is null
       and action in ('ajout', 'modification', 'suppression') and absence_id is not null and commercial_record_id is not null
       and (absence_avant is null) = (action = 'ajout') and (absence_apres is null) = (action = 'suppression'))
  );

comment on table public.reglages_journal is
  'Journal immuable des modifications des réglages (lot 7) et des absences (lot 8 bis) : qui, quand, quoi, avant, après.';

-- Toute écriture dans absences entre au journal (écran : auteur posé par la fonction
-- d'écriture ; SQL à la main : « SQL : » suivi du rôle), comme journaliser_reglage.
create function public.journaliser_absence() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_ancienne jsonb;
  v_nouvelle jsonb;
begin
  if tg_op <> 'INSERT' then
    v_ancienne := jsonb_build_object('commercial_record_id', old.commercial_record_id, 'du', old.du, 'au', old.au);
  end if;
  if tg_op <> 'DELETE' then
    v_nouvelle := jsonb_build_object('commercial_record_id', new.commercial_record_id, 'du', new.du, 'au', new.au);
  end if;
  insert into public.reglages_journal (cle, objet, action, absence_id, commercial_record_id, absence_avant, absence_apres, auteur)
  values ('absence', 'absence',
          case tg_op when 'INSERT' then 'ajout' when 'UPDATE' then 'modification' else 'suppression' end,
          case when tg_op = 'DELETE' then old.id else new.id end,
          case when tg_op = 'DELETE' then old.commercial_record_id else new.commercial_record_id end,
          v_ancienne, v_nouvelle,
          coalesce(nullif(btrim(current_setting('pilotage.auteur_reglage', true)), ''), 'SQL : ' || session_user));
  return null;
end;
$$;

create trigger absences_journalisees_ajout_suppression after insert or delete on public.absences
  for each row execute function public.journaliser_absence();
create trigger absences_journalisees_modification after update on public.absences
  for each row when ((old.commercial_record_id, old.du, old.au) is distinct from (new.commercial_record_id, new.du, new.au))
  execute function public.journaliser_absence();

-- Commerciaux pour qui une absence peut être saisie : actifs, au périmètre affiché
-- (Équipe, Équipe - CA seulement, Freelance), donc hors « Hors dashboard » et périmètre vide.
create function public.commerciaux_absences()
returns table (record_id text, nom text, bloc text)
  language sql stable security invoker set search_path = ''
as $$
  select p.record_id, p.nom, p.bloc from public.personnes_affichees() p order by p.ordre, p.nom;
$$;

-- Auteur d'une écriture depuis l'écran, posé pour la transaction (lu par le journal).
create function public.poser_auteur_absence(p_auteur text) returns void
  language plpgsql security invoker set search_path = ''
as $$
begin
  if p_auteur is null or length(btrim(p_auteur)) = 0 then
    raise exception 'absence : auteur absent' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('pilotage.auteur_reglage', btrim(p_auteur), true);
end;
$$;

create function public.ajouter_absence(p_auteur text, p_commercial text, p_du date, p_au date) returns bigint
  language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform public.poser_auteur_absence(p_auteur);
  if not exists (select 1 from public.personnes_affichees() p where p.record_id = p_commercial) then
    raise exception 'absence : commercial non éligible (%) : commercial actif hors « Hors dashboard » attendu', p_commercial
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.absences (commercial_record_id, du, au) values (p_commercial, p_du, p_au) returning id into v_id;
  return v_id;
end;
$$;

-- Modification des dates seules : changer de commercial = supprimer puis ajouter.
create function public.modifier_absence(p_auteur text, p_id bigint, p_du date, p_au date) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_absence(p_auteur);
  update public.absences a set du = p_du, au = p_au, modifie_le = now() where a.id = p_id;
  if not found then
    raise exception 'absence % introuvable : rien n''a été modifié', p_id using errcode = 'no_data_found';
  end if;
end;
$$;

create function public.supprimer_absence(p_auteur text, p_id bigint) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.poser_auteur_absence(p_auteur);
  delete from public.absences a where a.id = p_id;
  if not found then
    raise exception 'absence % introuvable : rien n''a été supprimé', p_id using errcode = 'no_data_found';
  end if;
end;
$$;

-- Absences pour l'écran : nom du commercial (annuaire Airtable) et retour au jour ouvré
-- suivant la fin (C6, jour_ouvre_suivant du lot 8). Les plus récentes d'abord.
create function public.liste_absences()
returns table (id bigint, commercial_record_id text, nom text, du date, au date, retour date, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select a.id, a.commercial_record_id, c.hubspot_name, a.du, a.au, public.jour_ouvre_suivant(a.au), a.modifie_le
    from public.absences a
    left join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
   order by a.du desc, a.id desc;
$$;

-- Jours d'absence de chaque commercial entre deux dates incluses : UNE définition de « absent
-- ce jour-là », lue par les moyennes de la semaine, l'alerte C et la série C18 (d).
create function public.jours_absence(p_debut date, p_fin date)
returns table (commercial_record_id text, jour date)
  language sql stable security invoker set search_path = ''
as $$
  select a.commercial_record_id, g.jour::date
    from public.absences a
    cross join lateral generate_series(greatest(a.du, p_debut)::timestamp, least(a.au, p_fin)::timestamp, interval '1 day') g(jour)
   where a.du <= p_fin and a.au >= p_debut;
$$;

-- ---------------------------------------------------------------------------
-- activite_jour : même définition (lot 6 bis), plus l'instant du premier appel, pour
-- comparer à l'heure limite à la seconde (l'écran n'affiche que HH:MM).
-- ---------------------------------------------------------------------------

drop function public.activite_jour(date);

create function public.activite_jour(p_jour date default null)
returns table (
  jour date, bloc text, ligne text, commercial_record_id text, nom text,
  heure_premier_appel text, heure_dernier_appel text, nb_appels integer, duree_totale_secondes integer,
  nb_decroches integer, taux_decroche_pct numeric(5, 1), contacts_uniques integer, plus_long_trou_secondes integer,
  seuil_decroche_secondes numeric(12, 2), ordre integer, premier_appel_le timestamptz
)
  language sql stable security invoker set search_path = ''
as $$
  with bornes as (
    select j.jour,
           (j.jour::timestamp at time zone 'Europe/Paris') as debut,
           ((j.jour + 1)::timestamp at time zone 'Europe/Paris') as fin
      from (select coalesce(p_jour, public.aujourdhui_paris()) as jour) j
  ),
  seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  ),
  personnes as (
    select c.record_id, c.hubspot_name, public.bloc_activite(c.perimetre) as bloc
      from public.airtable_commerciaux c
     where c.statut = 'actif' and public.bloc_activite(c.perimetre) in ('equipe', 'freelances')
  ),
  appels as (
    select a.commercial_record_id, a.numero_hache, a.debut, a.fin, a.duree_conversation,
           coalesce(a.duree_conversation > s.secondes, false) as decroche,
           public.bloc_activite(c.perimetre) as bloc
      from bornes b
      cross join seuil s
      cross join lateral public.appels_sortants(b.debut, b.fin) a
      join public.airtable_commerciaux c on c.record_id = a.commercial_record_id
     where a.doublon_de is null
  ),
  trous as (
    select x.commercial_record_id, round(max(greatest(extract(epoch from (x.debut - x.fin_precedente)), 0)))::int as trou
      from (
        select a.commercial_record_id, a.debut,
               max(a.fin) over (partition by a.commercial_record_id order by a.debut, a.fin
                                rows between unbounded preceding and 1 preceding) as fin_precedente
          from appels a
      ) x
     where x.fin_precedente is not null
     group by x.commercial_record_id
  ),
  blocs (bloc, ordre) as (
    values ('equipe', 10), ('freelances', 20)
  ),
  lignes as (
    select p.bloc, 'commercial'::text as ligne, p.record_id as commercial_record_id, p.hubspot_name as nom,
           min(a.debut) as premier, max(a.debut) as dernier, count(a.debut)::int as nb,
           coalesce(round(sum(a.duree_conversation)), 0)::int as duree,
           count(*) filter (where a.decroche)::int as decroches,
           count(distinct a.numero_hache) filter (where a.decroche)::int as contacts,
           t.trou, bl.ordre
      from personnes p
      join blocs bl on bl.bloc = p.bloc
      left join appels a on a.commercial_record_id = p.record_id
      left join trous t on t.commercial_record_id = p.record_id
     group by p.bloc, p.record_id, p.hubspot_name, t.trou, bl.ordre
    union all
    select bl.bloc, 'total', null, null,
           min(a.debut), max(a.debut), count(a.debut)::int,
           coalesce(round(sum(a.duree_conversation)), 0)::int,
           count(*) filter (where a.decroche)::int,
           count(distinct a.numero_hache) filter (where a.decroche)::int,
           null::int, bl.ordre + 5
      from blocs bl
      left join appels a on a.bloc = bl.bloc
     group by bl.bloc, bl.ordre
  )
  select b.jour, l.bloc, l.ligne, l.commercial_record_id, l.nom,
         to_char(l.premier at time zone 'Europe/Paris', 'HH24:MI'),
         to_char(l.dernier at time zone 'Europe/Paris', 'HH24:MI'),
         l.nb, l.duree, l.decroches,
         case when l.nb > 0 then round(100.0 * l.decroches / l.nb, 1)::numeric(5, 1) end,
         l.contacts, l.trou, s.secondes::numeric(12, 2), l.ordre, l.premier
    from lignes l cross join bornes b cross join seuil s
   order by l.ordre, l.nom;
$$;

-- ---------------------------------------------------------------------------
-- Moyennes d'activité de la semaine (lot 4) sans les jours d'absence (C27).
-- ---------------------------------------------------------------------------

-- Définition du lot 4 inchangée, sauf : pour chaque commercial, n = jours ouvrés terminés
-- de la semaine MOINS ses jours d'absence (jours_retenus) ; les appels, le temps et le
-- premier appel d'un jour d'absence sortent des moyennes (et de appels_jours_ouvres et
-- duree_jours_ouvres_secondes, qui en sont les numérateurs). jours_ouvres_termines reste
-- le nombre de jours ouvrés terminés de la semaine. jours_retenus = 0 : moyennes null.
-- Les appels du week-end et des fériés restent à part, inchangés.
drop function public.moyennes_activite_semaine(date, date);

create function public.moyennes_activite_semaine(p_jour date default null, p_aujourdhui date default null)
returns table (
  lundi date, dimanche date, jours_ouvres_termines integer, bloc text, commercial_record_id text, nom text,
  appels_jours_ouvres integer, duree_jours_ouvres_secondes integer, appels_par_jour numeric(8, 1),
  duree_par_jour_secondes integer, heure_moyenne_premier_appel text, jours_avec_appel integer,
  appels_hors_jours_ouvres integer, duree_hors_jours_ouvres_secondes integer, ordre integer,
  jours_retenus integer, jours_absence integer
)
  language sql stable security invoker set search_path = ''
as $$
  with p as (
    select coalesce(p_aujourdhui, public.aujourdhui_paris()) as auj
  ),
  s as (
    select date_trunc('week', coalesce(p_jour, p.auj)::timestamp)::date as lundi, p.auj from p
  ),
  ouvres_termines as (
    select o.jour from s cross join lateral public.jours_ouvres(s.lundi, s.lundi + 6) o where o.jour < s.auj
  ),
  n as (
    select count(*)::int as n from ouvres_termines
  ),
  absents as (
    select ab.commercial_record_id, ab.jour from s cross join lateral public.jours_absence(s.lundi, s.lundi + 6) ab
  ),
  absences_retenues as (
    select x.commercial_record_id, count(*)::int as nb from absents x join ouvres_termines o on o.jour = x.jour group by x.commercial_record_id
  ),
  appels as (
    select a.commercial_record_id, a.debut, a.duree_conversation, public.jour_paris(a.debut) as jour
      from s
      cross join lateral public.appels_sortants(s.lundi::timestamp at time zone 'Europe/Paris',
                                                (s.lundi + 7)::timestamp at time zone 'Europe/Paris') a
     where a.doublon_de is null and a.commercial_record_id is not null
  ),
  classes as (
    select a.*, public.est_jour_ouvre(a.jour) as ouvre, a.jour < s.auj as termine,
           exists (select 1 from absents x where x.commercial_record_id = a.commercial_record_id and x.jour = a.jour) as absent
      from appels a cross join s
  ),
  agg as (
    select c.commercial_record_id,
           (count(*) filter (where c.ouvre and c.termine and not c.absent))::int as nb_jo,
           coalesce(sum(c.duree_conversation) filter (where c.ouvre and c.termine and not c.absent), 0) as duree_jo,
           (count(*) filter (where not c.ouvre))::int as nb_hjo,
           coalesce(sum(c.duree_conversation) filter (where not c.ouvre), 0) as duree_hjo
      from classes c group by c.commercial_record_id
  ),
  premiers as (
    select c.commercial_record_id, c.jour, min(c.debut) as premier
      from classes c where c.ouvre and c.termine and not c.absent group by c.commercial_record_id, c.jour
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
  ),
  retenus as (
    select pe.record_id, n.n - coalesce(ar.nb, 0) as jr, coalesce(ar.nb, 0) as ja
      from personnes pe cross join n left join absences_retenues ar on ar.commercial_record_id = pe.record_id
  )
  select s.lundi, s.lundi + 6, n.n, pe.bloc, pe.record_id, pe.hubspot_name,
         coalesce(ag.nb_jo, 0), floor(coalesce(ag.duree_jo, 0) + 0.5)::int,
         case when r.jr > 0 then (floor(coalesce(ag.nb_jo, 0) * 10.0 / r.jr + 0.5) / 10)::numeric(8, 1) end,
         case when r.jr > 0 then floor(coalesce(ag.duree_jo, 0) / r.jr + 0.5)::int end,
         to_char(make_interval(secs => pm.secondes::double precision), 'HH24:MI'),
         coalesce(pm.jours, 0),
         coalesce(ag.nb_hjo, 0), floor(coalesce(ag.duree_hjo, 0) + 0.5)::int,
         bl.ordre, r.jr, r.ja
    from personnes pe
    join blocs bl on bl.bloc = pe.bloc
    join retenus r on r.record_id = pe.record_id
    cross join s
    cross join n
    left join agg ag on ag.commercial_record_id = pe.record_id
    left join pm on pm.commercial_record_id = pe.record_id
   order by bl.ordre, pe.hubspot_name;
$$;

-- ---------------------------------------------------------------------------
-- C18 (d) : jours ouvrés sans vente, sans les jours d'absence pour l'alerte.
-- ---------------------------------------------------------------------------

-- Définition du lot 6 inchangée ; p_hors_absences (faux par défaut : vue détaillée
-- inchangée) retire les jours d'absence du commercial de la série : elle commence au
-- premier jour ouvré non absent après sa dernière vente et ne compte que ces jours.
drop function public.jours_sans_vente(date);

create function public.jours_sans_vente(p_jour date default null, p_hors_absences boolean default false)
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
  absents as (
    select ab.commercial_record_id, ab.jour
      from j cross join lateral public.jours_absence(j.jour - 400, j.jour - 1) ab
     where coalesce(p_hors_absences, false)
  ),
  ventes as (
    select va.commercial_record_id, max(va.date_ca) as derniere
      from j cross join lateral public.ventes_attribuees(j.jour - 400, j.jour - 1, j.jour) va
     where va.vente and va.commercial_record_id is not null and va.date_ca in (select o.jour from ouvres o)
     group by va.commercial_record_id
  )
  select r.bloc, r.record_id, r.nom, v.derniere,
         (select min(o.jour) from ouvres o
           where (v.derniere is null or o.jour > v.derniere)
             and not exists (select 1 from absents x where x.commercial_record_id = r.record_id and x.jour = o.jour)),
         (select count(*) from ouvres o
           where (v.derniere is null or o.jour > v.derniere)
             and not exists (select 1 from absents x where x.commercial_record_id = r.record_id and x.jour = o.jour))::int,
         v.derniere is null,
         case r.bloc when 'equipe' then 10 else 20 end
    from public.commerciaux_rattachables() r
    left join ventes v on v.commercial_record_id = r.record_id
   order by 8, r.nom;
$$;

-- ---------------------------------------------------------------------------
-- B et C : évaluation d'un jour, par commercial du bloc Équipe (une seule implémentation)
-- ---------------------------------------------------------------------------

-- Pour chaque commercial du bloc Équipe de l'écran quotidien (activite_jour : Équipe hors
-- « CA seulement », C7 ; freelances à part, C8) et le jour p_jour :
--   etat        absent (absence qui couvre p_jour, C27), sans_appel (aucun appel passé),
--               present ; seul « present » est évalué par B et C ;
--   B           premier_appel_tardif = heure de Paris du premier appel sortant strictement
--               après heure_limite_premier_appel (HHMM, à la seconde : 11:00:00 non, 11:00:01 oui) ;
--   C           moyenne = appels passés des jours ouvrés (C6) de [p_jour − 28 ; p_jour − 1]
--               ayant au moins un appel et hors absence, par activite_jour ;
--               jours_retenus < jours_min_moyenne_activite : non évaluée (motif) ;
--               baisse si nb_appels <= moyenne × (1 − seuil / 100), en arithmétique exacte
--               (nb × 100 × jours <= total × (100 − seuil)) : −30 % pile déclenche.
-- moyenne_appels : affichage, une décimale, demi vers le haut. retour : jour ouvré suivant
-- la fin de l'absence (C27).
create function public.alertes_activite(p_jour date)
returns table (
  jour date, commercial_record_id text, nom text, etat text, absence_du date, absence_au date, retour date,
  nb_appels integer, premier_appel_le timestamptz, heure_premier_appel text, heure_limite text, premier_appel_tardif boolean,
  jours_retenus integer, total_appels_retenus integer, moyenne_appels numeric(8, 1), seuil_pct numeric(12, 2), jours_min integer,
  activite_evaluee boolean, activite_en_baisse boolean, motif_activite text, ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  with reg as (
    select public.reglage('heure_limite_premier_appel')::int as limite,
           public.reglage('seuil_baisse_activite_pct') as seuil,
           public.reglage('jours_min_moyenne_activite')::int as jmin
  ),
  du_jour as (
    select a.commercial_record_id, a.nom, a.nb_appels, a.premier_appel_le, row_number() over (order by a.nom, a.commercial_record_id)::int as ordre
      from public.activite_jour(p_jour) a
     where a.bloc = 'equipe' and a.ligne = 'commercial'
  ),
  historique as (
    select a.commercial_record_id, count(*)::int as jours, sum(a.nb_appels)::int as total
      from public.jours_ouvres(p_jour - 28, p_jour - 1) o
      cross join lateral public.activite_jour(o.jour) a
     where a.bloc = 'equipe' and a.ligne = 'commercial' and a.nb_appels > 0
       and not exists (select 1 from public.jours_absence(p_jour - 28, p_jour - 1) x
                        where x.commercial_record_id = a.commercial_record_id and x.jour = o.jour)
     group by a.commercial_record_id
  ),
  e as (
    select d.*, ab.du, ab.au,
           case when ab.id is not null then 'absent' when d.nb_appels = 0 then 'sans_appel' else 'present' end as etat,
           coalesce(h.jours, 0) as jours, coalesce(h.total, 0) as total,
           make_time(reg.limite / 100, reg.limite % 100, 0) as limite, reg.seuil, reg.jmin
      from du_jour d
      cross join reg
      left join public.absences ab on ab.commercial_record_id = d.commercial_record_id and p_jour between ab.du and ab.au
      left join historique h on h.commercial_record_id = d.commercial_record_id
  )
  select p_jour, e.commercial_record_id, e.nom, e.etat, e.du, e.au,
         case when e.au is not null then public.jour_ouvre_suivant(e.au) end,
         e.nb_appels, e.premier_appel_le,
         to_char(e.premier_appel_le at time zone 'Europe/Paris', 'HH24:MI:SS'),
         to_char(e.limite, 'HH24:MI'),
         case when e.etat = 'present' then (e.premier_appel_le at time zone 'Europe/Paris')::time > e.limite end,
         e.jours, e.total,
         case when e.jours > 0 then (floor(e.total * 10.0 / e.jours + 0.5) / 10)::numeric(8, 1) end,
         e.seuil::numeric(12, 2), e.jmin,
         e.etat = 'present' and e.jours >= e.jmin,
         case when e.etat = 'present' and e.jours >= e.jmin
              then e.nb_appels::numeric * 100 * e.jours <= e.total::numeric * (100 - e.seuil) end,
         case when e.etat = 'absent' then format('absent ce jour-là (absence du %s au %s)', to_char(e.du, 'DD/MM/YYYY'), to_char(e.au, 'DD/MM/YYYY'))
              when e.etat = 'sans_appel' then 'aucun appel passé ce jour-là'
              when e.jours < e.jmin then format('non évaluée : %s jour(s) retenu(s) sur 28 jours, minimum %s', e.jours, e.jmin) end,
         e.ordre
    from e
   order by e.ordre;
$$;

-- ---------------------------------------------------------------------------
-- Moteur d'alertes : deux règles de plus, évaluées avec le brief du matin.
-- ---------------------------------------------------------------------------

--   premier_appel_tardif  cle = commercial:jour évalué (une ligne par commercial et jour) ;
--   activite_en_baisse    cle = commercial:jour évalué.
alter table public.alertes drop constraint alertes_regle_check;
alter table public.alertes add constraint alertes_regle_check check (
  regle in ('brief_matin', 'equipe_mercredi', 'baisse_n1', 'devis_non_signe', 'jours_sans_vente', 'premier_appel_tardif', 'activite_en_baisse')
);

-- Évaluation du lot 6 reprise telle quelle, plus :
--   2c. jours_sans_vente(v_jour, true) : les jours d'absence ne comptent pas (C27) ; la
--       liste « jours » est celle des derniers jours ouvrés non absents du commercial ;
--   2e. alertes d'appels sur le dernier jour ouvré (C21) : fail-closed si la collecte
--       Aircall ou Flunter est en retard (etat_collectes, même réglage que pour Airtable) ;
--       sinon une ligne par règle et commercial du bloc Équipe (alertes_activite),
--       déclenchée dans le brief ou « sans_objet » avec son état et son motif ;
--   2d. le brief reprend en plus « activite » : jour évalué, évaluée ou non (motif), les
--       commerciaux sans appel et ceux en congé (retour au jour ouvré suivant la fin).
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
  v_retard_appels text;
  v_activite  jsonb;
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
    -- C21 : dernier jour ouvré strictement avant aujourd'hui (CA du brief et alertes d'appels).
    select max(o.jour) into v_dernier_ouvre from public.jours_ouvres(v_jour - 31, v_jour - 1) o;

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

    -- 2c. Jours ouvrés consécutifs sans vente (C13), par commercial de l'équipe ; les jours
    -- d'absence du commercial ne comptent pas (C27).
    v_nb_jours := public.reglage('jours_sans_vente')::int;
    insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                execution_id, brief_id, statut_envoi)
    with derniers as (
      select o.jour from public.jours_ouvres(v_jour - 400, v_jour - 1) o order by o.jour desc limit v_nb_jours
    ),
    absents as (
      select x.commercial_record_id, x.jour from public.jours_absence(v_jour - 400, v_jour - 1) x
    ),
    series as (
      -- Lot 6 : même fonction que la vue détaillée (jours_sans_vente), équipe seulement ;
      -- lot 8 bis : sans les jours d'absence.
      select j.commercial_record_id as record_id, j.nom, j.derniere_vente as derniere, j.debut_serie as debut
        from public.jours_sans_vente(v_jour, true) j
       where j.bloc = 'equipe'
         and (select count(*) from derniers) = v_nb_jours
         and j.nb_jours >= v_nb_jours
    )
    select 'jours_sans_vente', s.record_id || ':' || s.debut, s.debut, v_jour - 1, s.record_id, true,
           jsonb_build_object('jours', (select jsonb_agg(x.jour order by x.jour)
                                          from (select o.jour from public.jours_ouvres(v_jour - 400, v_jour - 1) o
                                                 where not exists (select 1 from absents a
                                                                    where a.commercial_record_id = s.record_id and a.jour = o.jour)
                                                 order by o.jour desc limit v_nb_jours) x),
                              'derniere_vente', s.derniere, 'nb_jours', v_nb_jours, 'nom', s.nom),
           p_maintenant, p_execution, v_brief, 'dans_le_brief'
      from series s
     order by s.nom
    on conflict (regle, cle) do nothing;
    get diagnostics v_n = row_count;
    v_creees := v_creees + v_n;

    -- 2e. Alertes d'appels du dernier jour ouvré (C18 amendée, C27).
    select string_agg(format('collecte %s en retard (dernière réussite : %s ; seuil : %s h)',
                             case ec.source when 'aircall' then 'Aircall' else 'Flunter' end,
                             coalesce(to_char(ec.derniere_reussite at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), 'aucune'),
                             public.reglage('retard_collecte_heures')::text), ', ' order by ec.source)
      into v_retard_appels
      from public.etat_collectes(p_maintenant) ec
     where ec.source in ('aircall', 'flunter') and (ec.derniere_reussite is null or ec.en_retard);

    if v_dernier_ouvre is null then
      v_motifs := v_motifs || 'alertes d’appels non évaluées : aucun jour ouvré dans les 31 jours précédents'::text;
      v_activite := jsonb_build_object('evaluee', false, 'jour', null, 'motif', 'aucun jour ouvré dans les 31 jours précédents',
                                       'sans_appel', '[]'::jsonb, 'en_conge', '[]'::jsonb);
    elsif v_retard_appels is not null then
      -- Fail-closed : aucune alerte d'appels sur des données en retard ; le congé, lui, ne
      -- dépend que des absences.
      v_motifs := v_motifs || format('alertes d’appels non évaluées : %s', v_retard_appels);
      v_activite := jsonb_build_object(
        'evaluee', false, 'jour', v_dernier_ouvre, 'motif', v_retard_appels, 'sans_appel', '[]'::jsonb,
        'en_conge', coalesce((select jsonb_agg(jsonb_build_object('commercial_record_id', a.commercial_record_id, 'nom', a.nom,
                                                                 'du', a.absence_du, 'au', a.absence_au, 'retour', a.retour) order by a.ordre)
                                from public.alertes_activite(v_dernier_ouvre) a where a.etat = 'absent'), '[]'::jsonb));
    else
      insert into public.alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le,
                                  execution_id, brief_id, statut_envoi)
      with a as materialized (
        select * from public.alertes_activite(v_dernier_ouvre)
      ),
      lignes as (
        select 1 as rang, a.ordre, 'premier_appel_tardif'::text as regle, a.commercial_record_id, coalesce(a.premier_appel_tardif, false) as declenchee,
               jsonb_build_object('jour', a.jour, 'etat', a.etat, 'nom', a.nom, 'nb_appels', a.nb_appels,
                                  'heure_premier_appel', a.heure_premier_appel, 'heure_limite', a.heure_limite,
                                  'retour', a.retour, 'motif', case when a.etat <> 'present' then a.motif_activite end) as valeurs
          from a
        union all
        select 2, a.ordre, 'activite_en_baisse', a.commercial_record_id, coalesce(a.activite_en_baisse, false),
               jsonb_build_object('jour', a.jour, 'etat', a.etat, 'nom', a.nom, 'nb_appels', a.nb_appels,
                                  'evaluee', a.activite_evaluee, 'moyenne_appels', a.moyenne_appels, 'jours_retenus', a.jours_retenus,
                                  'total_appels_retenus', a.total_appels_retenus, 'seuil_pct', a.seuil_pct, 'jours_min', a.jours_min,
                                  'fenetre_debut', a.jour - 28, 'fenetre_fin', a.jour - 1, 'retour', a.retour, 'motif', a.motif_activite)
          from a
      )
      select l.regle, l.commercial_record_id || ':' || v_dernier_ouvre, v_dernier_ouvre, v_dernier_ouvre, l.commercial_record_id,
             l.declenchee, l.valeurs, p_maintenant, p_execution,
             case when l.declenchee then v_brief end,
             case when l.declenchee then 'dans_le_brief' else 'sans_objet' end
        from lignes l
       order by l.rang, l.ordre
      on conflict (regle, cle) do nothing;
      get diagnostics v_n = row_count;
      v_creees := v_creees + v_n;

      -- Sans appel et en congé : lus dans les lignes de la règle B qui viennent d'être
      -- inscrites (une par commercial du bloc Équipe), sans second calcul.
      select jsonb_build_object(
               'evaluee', true, 'jour', v_dernier_ouvre, 'motif', null,
               'sans_appel', coalesce(jsonb_agg(jsonb_build_object('commercial_record_id', x.commercial_record_id, 'nom', x.valeurs ->> 'nom')
                                                order by x.id) filter (where x.valeurs ->> 'etat' = 'sans_appel'), '[]'::jsonb),
               'en_conge', coalesce(jsonb_agg(jsonb_build_object('commercial_record_id', x.commercial_record_id, 'nom', x.valeurs ->> 'nom',
                                                                 'retour', x.valeurs ->> 'retour')
                                              order by x.id) filter (where x.valeurs ->> 'etat' = 'absent'), '[]'::jsonb))
        into v_activite
        from public.alertes x
       where x.regle = 'premier_appel_tardif' and x.periode_debut = v_dernier_ouvre;
    end if;

    -- 2d. Le brief, composé des fonctions existantes.
    -- C21 : CA du dernier jour ouvré strictement avant aujourd'hui (même calendrier
    -- jours_ouvres, même fonction ca_jour). Le CA du week-end et des fériés n'y figure pas ;
    -- il reste compté dans sa semaine. Aucun jour ouvré dans les 31 jours : non disponible.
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
             'activite', v_activite,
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
-- Écrans : ordre des réglages, réglages de la page Alertes, journal des réglages.
-- ---------------------------------------------------------------------------

create or replace function public.liste_reglages()
  returns table (cle text, valeur numeric, unite text, libelle text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle, r.modifie_le
    from public.reglages r
   order by array_position(array[
             'objectif_equipe_hebdo', 'retard_collecte_heures', 'debut_couverture_n1', 'seuil_decroche_secondes',
             'heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct',
             'seuil_baisse_n1_pct', 'seuil_devis_jours', 'jours_sans_vente',
             'heure_limite_premier_appel', 'seuil_baisse_activite_pct', 'jours_min_moyenne_activite',
             'delai_expiration_envoi_heures',
             'delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct'
           ]::text[], r.cle) nulls last, r.cle;
$$;

create or replace function public.reglages_alertes()
returns table (cle text, valeur numeric, unite text, libelle text)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle from public.reglages r
   where r.cle in ('heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct', 'seuil_baisse_n1_pct',
                   'seuil_devis_jours', 'jours_sans_vente', 'heure_limite_premier_appel', 'seuil_baisse_activite_pct',
                   'jours_min_moyenne_activite', 'delai_expiration_envoi_heures', 'objectif_equipe_hebdo', 'retard_collecte_heures')
   order by r.cle;
$$;

-- Journal affiché sous le formulaire : réglages (valeurs) et absences (avant, après), du
-- plus récent au plus ancien. Une absence est libellée par le nom du commercial.
drop function public.journal_reglages(integer);

create function public.journal_reglages(p_limite integer)
  returns table (
    id bigint, objet text, action text, cle text, libelle text, unite text, ancienne_valeur numeric, nouvelle_valeur numeric,
    absence_avant jsonb, absence_apres jsonb, auteur text, modifie_le timestamptz
  )
  language sql stable security invoker set search_path = ''
as $$
  select j.id, j.objet, j.action, j.cle,
         case when j.objet = 'absence' then 'Absence : ' || coalesce(c.hubspot_name, j.commercial_record_id)
              else coalesce(r.libelle, j.cle || ' (réglage supprimé)') end,
         case when j.objet = 'absence' then '' else coalesce(r.unite, '') end,
         j.ancienne_valeur, j.nouvelle_valeur, j.absence_avant, j.absence_apres, j.auteur, j.modifie_le
    from public.reglages_journal j
    left join public.reglages r on j.objet = 'reglage' and r.cle = j.cle
    left join public.airtable_commerciaux c on j.objet = 'absence' and c.record_id = j.commercial_record_id
   order by j.modifie_le desc, j.id desc
   limit greatest(coalesce(p_limite, 50), 0);
$$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour l'API publique ; le serveur lit absences et écrit par les trois
-- fonctions (security definer, propriétaire postgres), jamais directement.
-- ---------------------------------------------------------------------------

revoke all on public.absences from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.absences from service_role;
grant select on public.absences to service_role;

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on function public.verifier_absence(), public.journaliser_absence(), public.poser_auteur_absence(text) from service_role;
revoke all on function public.declencher_alertes() from service_role;

grant execute on function
  public.commerciaux_absences(),
  public.ajouter_absence(text, text, date, date),
  public.modifier_absence(text, bigint, date, date),
  public.supprimer_absence(text, bigint),
  public.liste_absences(),
  public.jours_absence(date, date),
  public.activite_jour(date),
  public.moyennes_activite_semaine(date, date),
  public.jours_sans_vente(date, boolean),
  public.alertes_activite(date),
  public.evaluer_alertes(bigint, timestamptz),
  public.liste_reglages(),
  public.reglages_alertes(),
  public.journal_reglages(integer)
to service_role;
