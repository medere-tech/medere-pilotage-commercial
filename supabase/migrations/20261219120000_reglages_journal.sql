-- Lot 7 — Accès restreint et écran des réglages (Q27, ADR-004 amendée le 16/12/2026).
--
-- Les réglages métier (table reglages, lots 2 à 6) deviennent modifiables à l'écran par
-- les personnes autorisées. Chaque modification est journalisée : qui, quand, réglage,
-- ancienne et nouvelle valeur. Le journal est immuable.
--
-- - Le journal est rempli par un déclencheur sur reglages : toute modification d'une
--   valeur y entre, qu'elle vienne de l'écran (auteur = email de la personne connectée,
--   posé pour la transaction par modifier_reglages) ou d'une requête SQL lancée à la main
--   (auteur = « SQL : » suivi du rôle de la session).
-- - Seule voie d'écriture du serveur : modifier_reglages(auteur, valeurs). Le rôle
--   service_role n'a toujours que la lecture sur reglages (migration du lot 2) et aucun
--   droit d'écriture sur le journal. Toutes les valeurs d'un envoi sont appliquées dans
--   une transaction : les contraintes de la table (dont la fenêtre du brief, vérifiée en
--   fin de transaction) refusent l'ensemble ou rien.
-- - RLS active, aucune politique, rien pour anon et authenticated.

-- Pas de clé étrangère vers reglages : l'historique survit au réglage, et supprimer un
-- réglage reste possible (le calcul d'un réglage absent est fail-closed, lots 4 et 5).
create table public.reglages_journal (
  id              bigint generated always as identity primary key,
  cle             text not null,
  ancienne_valeur numeric(12, 2) not null,
  nouvelle_valeur numeric(12, 2) not null,
  auteur          text not null check (length(btrim(auteur)) > 0),
  modifie_le      timestamptz not null default now()
);

comment on table public.reglages_journal is
  'Journal immuable des modifications des réglages (lot 7) : qui, quand, réglage, ancienne et nouvelle valeur.';

create index reglages_journal_modifie_le on public.reglages_journal (modifie_le desc, id desc);

alter table public.reglages_journal enable row level security;

-- Journal immuable : ni modification, ni suppression, ni vidage, quel que soit le rôle.
create function public.reglages_journal_immuable() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  raise exception 'journal des réglages : les lignes ne se modifient ni ne se suppriment (%)', tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger reglages_journal_immuable before update or delete on public.reglages_journal
  for each row execute function public.reglages_journal_immuable();
create trigger reglages_journal_sans_vidage before truncate on public.reglages_journal
  for each statement execute function public.reglages_journal_immuable();

-- Toute modification d'une valeur de reglages entre au journal.
create function public.journaliser_reglage() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.reglages_journal (cle, ancienne_valeur, nouvelle_valeur, auteur)
  values (new.cle, old.valeur, new.valeur,
          coalesce(nullif(btrim(current_setting('pilotage.auteur_reglage', true)), ''), 'SQL : ' || session_user));
  return null;
end;
$$;

create trigger reglages_journalises after update of valeur on public.reglages
  for each row when (old.valeur is distinct from new.valeur)
  execute function public.journaliser_reglage();

-- Écriture depuis l'écran. p_valeurs : objet JSON { cle: nombre }. Rend les réglages
-- réellement modifiés. Un réglage inconnu, une valeur non numérique ou un auteur vide
-- sont refusés ; les contraintes de la table s'appliquent telles quelles.
create function public.modifier_reglages(p_auteur text, p_valeurs jsonb)
  returns table (cle text, ancienne_valeur numeric, nouvelle_valeur numeric)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_cle     text;
  v_brut    jsonb;
  v_valeur  numeric;
  v_avant   numeric;
begin
  if p_auteur is null or length(btrim(p_auteur)) = 0 then
    raise exception 'modifier_reglages : auteur absent' using errcode = 'invalid_parameter_value';
  end if;
  if p_valeurs is null or jsonb_typeof(p_valeurs) <> 'object' then
    raise exception 'modifier_reglages : objet { réglage: valeur } attendu' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('pilotage.auteur_reglage', btrim(p_auteur), true);

  for v_cle, v_brut in select e.key, e.value from jsonb_each(p_valeurs) e order by e.key loop
    if jsonb_typeof(v_brut) <> 'number' then
      raise exception 'modifier_reglages : valeur non numérique pour « % »', v_cle using errcode = 'invalid_parameter_value';
    end if;
    v_valeur := (v_brut #>> '{}')::numeric;
    select r.valeur into v_avant from public.reglages r where r.cle = v_cle for update;
    if not found then
      raise exception 'réglage « % » absent de la table reglages', v_cle using errcode = 'invalid_parameter_value';
    end if;
    if v_avant is distinct from round(v_valeur, 2) then
      update public.reglages r set valeur = v_valeur, modifie_le = now() where r.cle = v_cle;
      cle := v_cle;
      ancienne_valeur := v_avant;
      nouvelle_valeur := round(v_valeur, 2);
      return next;
    end if;
  end loop;
end;
$$;

-- Lecture de l'écran : tous les réglages, dans l'ordre de l'écran (CA, alertes, KPI),
-- les réglages inconnus de cette liste à la fin, par clé.
create function public.liste_reglages()
  returns table (cle text, valeur numeric, unite text, libelle text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select r.cle, r.valeur, r.unite, r.libelle, r.modifie_le
    from public.reglages r
   order by array_position(array[
             'objectif_equipe_hebdo', 'retard_collecte_heures', 'debut_couverture_n1', 'seuil_decroche_secondes',
             'heure_brief_matin', 'heure_fin_brief_matin', 'heure_alerte_mercredi', 'seuil_alerte_mercredi_pct',
             'seuil_baisse_n1_pct', 'seuil_devis_jours', 'jours_sans_vente', 'delai_expiration_envoi_heures',
             'delai_maturite_desinscriptions_jours', 'seuil_clients_non_appeles_jours', 'taux_variable_pct'
           ]::text[], r.cle) nulls last, r.cle;
$$;

-- Journal affiché sous le formulaire, du plus récent au plus ancien. Un réglage supprimé
-- depuis garde ses lignes, libellées par leur clé.
create function public.journal_reglages(p_limite integer)
  returns table (id bigint, cle text, libelle text, unite text, ancienne_valeur numeric, nouvelle_valeur numeric, auteur text, modifie_le timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select j.id, j.cle, coalesce(r.libelle, j.cle || ' (réglage supprimé)'), coalesce(r.unite, ''),
         j.ancienne_valeur, j.nouvelle_valeur, j.auteur, j.modifie_le
    from public.reglages_journal j
    left join public.reglages r on r.cle = j.cle
   order by j.modifie_le desc, j.id desc
   limit greatest(coalesce(p_limite, 50), 0);
$$;

-- Droits : rien pour l'API publique ; le serveur lit le journal et passe par
-- modifier_reglages pour écrire (security definer, propriétaire postgres).
-- Sur Supabase, les privilèges par défaut du schéma public donnent TOUS les droits à
-- service_role sur chaque table créée par postgres : la migration du lot 2 n'avait
-- retiré que ceux d'anon et authenticated. On ne laisse à service_role que la lecture de
-- reglages (aucun code du dépôt n'y écrit : relevé du lot 7).
revoke insert, update, delete, truncate, references, trigger on public.reglages from service_role;
revoke all on public.reglages_journal from public, anon, authenticated, service_role;
revoke all on function public.reglages_journal_immuable(), public.journaliser_reglage(),
  public.modifier_reglages(text, jsonb), public.liste_reglages(), public.journal_reglages(integer)
  from public, anon, authenticated, service_role;

grant select on public.reglages_journal to service_role;
grant execute on function public.modifier_reglages(text, jsonb), public.liste_reglages(), public.journal_reglages(integer)
  to service_role;
