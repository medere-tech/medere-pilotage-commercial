-- Lot 5 bis : fenêtre du brief du matin (cadrage, règle C20, décision de Déthié).
--
-- Constat en production le 11/12/2026 : la première exécution des alertes, à 23:10, a
-- produit le brief « du matin » du jour, car la règle était « à partir de 9:00, s'il n'y en
-- a pas encore eu aujourd'hui ». Convention unique : début inclus, fin exclue.
--   - brief du matin : un jour ouvré, de heure_brief_matin (9:00, incluse) à
--     heure_fin_brief_matin (12:00, exclue). Hors de la fenêtre, aucun brief pour ce jour ;
--     après la fenêtre, le motif « brief non produit : fenêtre dépassée » est écrit dans les
--     motifs de l'exécution ;
--   - alerte du mercredi : de heure_alerte_mercredi (20:00, incluse) à la fin du mercredi
--     (minuit exclu). Inchangée : la règle porte déjà sur le jour de Paris (isodow = 3) ;
--     aucun réglage de fin.
-- Les lignes existantes du journal ne sont pas touchées (déclencheur alertes_immuables) :
-- le brief du 11/12/2026 reste « non_configure » et ne partira jamais (C19).

insert into public.reglages (cle, valeur, unite, libelle) values
  ('heure_fin_brief_matin', 1200, 'heure (HHMM)', 'Fin (exclue) de la fenêtre du brief du matin, heure de Paris : après, aucun brief pour ce jour (C20)');

-- Contrainte fin > début : elle porte sur deux lignes de reglages, donc par un déclencheur
-- de contrainte, vérifié à la fin de la transaction (les deux heures peuvent changer ensemble).
create function public.verifier_fenetre_brief() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_debut numeric;
  v_fin   numeric;
begin
  select r.valeur into v_debut from public.reglages r where r.cle = 'heure_brief_matin';
  select r.valeur into v_fin from public.reglages r where r.cle = 'heure_fin_brief_matin';
  if v_debut is null or v_fin is null or v_fin <= v_debut then
    raise exception 'reglages_fenetre_brief_check : heure_fin_brief_matin (%) doit être postérieure à heure_brief_matin (%)',
      v_fin, v_debut using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger reglages_fenetre_brief
  after insert or update or delete on public.reglages
  deferrable initially deferred
  for each row execute function public.verifier_fenetre_brief();

-- Évaluation : seule la condition du brief change (fenêtre C20) et le motif de fenêtre
-- dépassée s'ajoute ; le reste est repris tel quel du lot 5.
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


-- Réglages affichés dans la page Alertes : la fin de la fenêtre du brief s'y ajoute.
create or replace function public.reglages_alertes()
returns table (cle text, valeur numeric, unite text, libelle text)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle from public.reglages r
   where r.cle in ('heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct', 'seuil_baisse_n1_pct',
                   'seuil_devis_jours', 'jours_sans_vente', 'delai_expiration_envoi_heures', 'objectif_equipe_hebdo', 'retard_collecte_heures')
   order by r.cle;
$$;


revoke all on function public.verifier_fenetre_brief() from public, anon, authenticated, service_role;
