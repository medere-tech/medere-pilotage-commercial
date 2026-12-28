-- Lot 9.4a : un seul bouton « Enregistrer » pour tout l'écran Réglages.
--
-- Une fonction en plus, rien d'autre : elle appelle les fonctions d'écriture existantes dans la
-- transaction de l'appel, donc tout est enregistré ou rien ne l'est. Chaque modification entre au
-- journal existant par les déclencheurs existants. Le moteur des alertes, le brief, les tables et les
-- valeurs ne sont pas touchés (tests/base/reglages-ecran.test.ts compare la base avant et après).
--
-- p_modifications, chaque partie facultative :
--   reglages  : { clé: nombre }
--   objectifs : [{ commercial, mois, montant }]                      montant null : objectif retiré
--   absences  : [{ id, commercial, du, au, supprimer }]              id null : ajout
--   journees  : [{ id, jour, libelle, supprimer }]                   id null : ajout
create function public.enregistrer_reglages_ecran(p_auteur text, p_modifications jsonb) returns void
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
  select k into v_inconnue from jsonb_object_keys(p_modifications) k where k not in ('reglages', 'objectifs', 'absences', 'journees') limit 1;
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

comment on function public.enregistrer_reglages_ecran(text, jsonb) is
  'Écran Réglages (lot 9.4a) : applique toutes les modifications, ou aucune, par les fonctions d''écriture existantes.';

revoke all on function public.enregistrer_reglages_ecran(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.enregistrer_reglages_ecran(text, jsonb) to service_role;
