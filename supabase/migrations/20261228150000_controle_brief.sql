-- Lot 9.5 : être prévenu quand le brief du matin n'est pas parti (cadrage, C56 ; ADR-003
-- amendée le 28/12/2026 ; décision de Déthié, option A).
--
--  1. Journal `controles_brief` : une ligne par jour, contrôlé ou non, avec la cause et le
--     sort du message. Table à part, jamais `alertes` : le moteur envoie ce qu'il trouve
--     dans `alertes` à la directrice commerciale, et le brief lit cette table.
--  2. `controler_brief` : regarde si le brief du jour est « envoye ». Il LIT le journal du
--     brief, ne l'écrit jamais et ne relance rien.
--  3. Tâche « controle-brief », minute 30 de chaque heure ; la fonction ne déclenche la
--     route qu'à 10 h de Paris : l'horaire ne dépend ni de l'heure d'été ni du fuseau de pg_cron.
--
-- La migration ne fait qu'ajouter : aucune fonction existante n'est redéfinie. Seule la liste
-- des cibles admises dans `declenchements` s'allonge. Aucun secret ni adresse ici.

create table public.controles_brief (
  id                 bigint generated always as identity primary key,
  jour               date not null,
  controle_le        timestamptz not null,
  -- Renseigné : le jour ne se contrôle pas, et brief_parti reste vide.
  motif_non_controle text,
  brief_parti        boolean,
  cause              text,
  -- Dernière erreur telle que le moteur l'a écrite : pour l'éditeur SQL, jamais envoyée ni affichée.
  detail             text,
  -- Prochain passage du moteur qui peut encore envoyer le brief ; vide : aucun.
  prochain_essai     timestamptz,
  configure          boolean not null,
  statut_envoi       text not null,
  envoye_le          timestamptz,
  erreur_envoi       text,
  constraint controles_brief_jour_key unique (jour),
  constraint controles_brief_motif_check check (motif_non_controle in ('week_end', 'jour_ferie', 'brief_plus_tard')),
  constraint controles_brief_resultat_check check ((motif_non_controle is null) = (brief_parti is not null)),
  constraint controles_brief_cause_check check (
    cause in ('slack', 'envoi_interrompu', 'envoi_non_tente', 'slack_non_configure', 'aucun_passage', 'donnees_en_retard', 'calcul_en_echec', 'inconnue')),
  constraint controles_brief_cause_presente_check check ((cause is not null) = (brief_parti is not distinct from false)),
  constraint controles_brief_statut_check check (statut_envoi in ('sans_objet', 'non_configure', 'envoi_en_cours', 'envoye', 'echec')),
  constraint controles_brief_envoi_check check ((statut_envoi = 'sans_objet') = (brief_parti is distinct from false)),
  constraint controles_brief_textes_check check (char_length(detail) <= 500 and char_length(erreur_envoi) <= 500)
);

comment on table public.controles_brief is
  'Lot 9.5 : contrôle quotidien du brief du matin (10 h 30, Paris). Une ligne par jour. N''alimente ni le brief ni les alertes.';

alter table public.controles_brief enable row level security;
-- Aucun droit direct : le serveur passe par les fonctions ci-dessous (security definer).
revoke all on public.controles_brief from public, anon, authenticated, service_role;
revoke all on sequence public.controles_brief_id_seq from public, anon, authenticated, service_role;

-- Contrôle du jour. `p_configure` : le destinataire du message est-il configuré ? Une seule
-- ligne et un seul message par jour ; un second appel relit la ligne, « a_envoyer » faux.
-- Security definer : lit `declenchements`, fermé au serveur.
create function public.controler_brief(p_configure boolean, p_maintenant timestamptz default now())
returns table (id bigint, jour date, brief_parti boolean, cause text, prochain_essai timestamptz, statut_envoi text, a_envoyer boolean)
  language plpgsql security definer set search_path = ''
as $$
declare
  v_jour      date := public.jour_paris(p_maintenant);
  v_motif     text;
  v_parti     boolean;
  v_cause     text;
  v_detail    text;
  -- Le moteur passe à la minute 10 de chaque heure (tâche « alertes »).
  v_prochain  timestamptz := date_trunc('hour', p_maintenant - interval '10 minutes') + interval '70 minutes';
  v_possible  boolean := false;
  v_brief     record;
  v_execution record;
  v_heure     integer := public.reglage('heure_brief_matin')::int;
  v_id        bigint;
begin
  if public.heure_paris_hhmm(p_maintenant) < 1030 then
    raise exception 'controler_brief : appel avant 10:30, heure de Paris : contrôle refusé';
  end if;

  -- Calendrier du brief (est_jour_ouvre, comme evaluer_alertes) : une journée spéciale est contrôlée.
  if extract(isodow from v_jour) > 5 then
    v_motif := 'week_end';
  elsif not public.est_jour_ouvre(v_jour) then
    v_motif := 'jour_ferie';
  else
    select a.statut_envoi, a.erreur_envoi, a.envoi_essais into v_brief
      from public.alertes a where a.regle = 'brief_matin' and a.cle = v_jour::text;
    v_parti := found and v_brief.statut_envoi = 'envoye';

    if v_parti then
      null;
    elsif found then
      v_detail := v_brief.erreur_envoi;
      v_cause := case v_brief.statut_envoi when 'echec' then 'slack' when 'envoi_en_cours' then 'envoi_interrompu'
                                           when 'a_envoyer' then 'envoi_non_tente' when 'non_configure' then 'slack_non_configure' else 'inconnue' end;
      -- Mêmes conditions que alertes_a_envoyer : à envoyer, ou en échec avec moins de 3 essais.
      v_possible := v_brief.statut_envoi = 'a_envoyer' or (v_brief.statut_envoi = 'echec' and v_brief.envoi_essais < 3);
    elsif public.heure_paris_hhmm(v_prochain - interval '1 hour') < v_heure then
      -- Aucun passage du moteur n'a encore eu lieu depuis l'heure réglée : rien n'est en retard.
      v_motif := 'brief_plus_tard';
      v_parti := null;
    else
      select e.statut, e.motifs, e.message into v_execution
        from public.alertes_executions e
       where e.debut >= (v_jour + make_time(v_heure / 100, v_heure % 100, 0)) at time zone 'Europe/Paris' and e.debut <= p_maintenant
       order by e.id desc limit 1;
      if not found then
        v_cause := 'aucun_passage';
        select 'dernier déclenchement : ' || d.statut || coalesce(', code ' || d.code_http, '') || coalesce(', ' || d.message_erreur, '') into v_detail
          from public.declenchements d
         where d.cible = 'alertes' and d.declenche_le <= p_maintenant and public.jour_paris(d.declenche_le) = v_jour
         order by d.id desc limit 1;
      else
        v_cause := case v_execution.statut when 'bloquee' then 'donnees_en_retard' when 'echec' then 'calcul_en_echec'
                                           when 'en_cours' then 'calcul_en_echec' else 'inconnue' end;
        v_detail := case when v_execution.statut = 'en_cours' then 'passage toujours en cours au moment du contrôle'
                         else coalesce(v_execution.message, array_to_string(v_execution.motifs, ' ; ')) end;
      end if;
      -- Même fenêtre que le brief : fin exclue.
      v_possible := public.jour_paris(v_prochain) = v_jour
                    and public.heure_paris_hhmm(v_prochain) < public.reglage('heure_fin_brief_matin');
    end if;
  end if;

  insert into public.controles_brief as c (jour, controle_le, motif_non_controle, brief_parti, cause, detail, prochain_essai, configure, statut_envoi)
  values (v_jour, p_maintenant, v_motif, v_parti, v_cause, left(v_detail, 500), case when v_possible then v_prochain end, p_configure,
          case when v_parti is distinct from false then 'sans_objet' when p_configure then 'envoi_en_cours' else 'non_configure' end)
  on conflict on constraint controles_brief_jour_key do nothing
  returning c.id into v_id;

  return query
  select c.id, c.jour, c.brief_parti, c.cause, c.prochain_essai, c.statut_envoi, v_id is not null and c.statut_envoi = 'envoi_en_cours'
    from public.controles_brief c where c.jour = v_jour;
end;
$$;

-- Compte rendu du message pris en charge.
create function public.marquer_controle_brief(p_id bigint, p_statut text, p_erreur text, p_maintenant timestamptz default now()) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if p_statut is null or p_statut not in ('envoye', 'echec') then
    raise exception 'marquer_controle_brief(%) : statut d''envoi invalide « % »', p_id, p_statut;
  end if;
  update public.controles_brief
     set statut_envoi = p_statut, envoye_le = case when p_statut = 'envoye' then p_maintenant end, erreur_envoi = left(p_erreur, 500)
   where id = p_id and statut_envoi = 'envoi_en_cours';
  if not found then
    raise exception 'marquer_controle_brief(%) : contrôle introuvable ou pas en cours d''envoi', p_id;
  end if;
end;
$$;

-- Derniers contrôles, pour la page Alertes. Le détail technique n'est pas rendu.
create function public.controles_brief_recents(p_nombre integer default 10)
returns table (jour date, motif_non_controle text, brief_parti boolean, cause text, statut_envoi text)
  language sql stable security definer set search_path = ''
as $$
  select c.jour, c.motif_non_controle, c.brief_parti, c.cause, c.statut_envoi
    from public.controles_brief c order by c.jour desc limit p_nombre;
$$;

-- Déclenchement journalisé comme les autres (lot 7 bis).
alter table public.declenchements drop constraint declenchements_cible_check;
alter table public.declenchements add constraint declenchements_cible_check check (cible in ('airtable', 'aircall', 'flunter', 'alertes', 'controle_brief'));

create function public.declencher_controle_brief(p_maintenant timestamptz default now()) returns bigint
  language plpgsql security invoker set search_path = ''
as $$
begin
  if extract(hour from p_maintenant at time zone 'Europe/Paris') <> 10 then
    return null;
  end if;
  return public.envoyer_declenchement('controle_brief', '/api/controle-brief', 'horaire', 'declencher_controle_brief', p_maintenant);
end;
$$;

revoke all on function
  public.controler_brief(boolean, timestamptz),
  public.marquer_controle_brief(bigint, text, text, timestamptz),
  public.controles_brief_recents(integer),
  public.declencher_controle_brief(timestamptz)
from public, anon, authenticated, service_role;
grant execute on function
  public.controler_brief(boolean, timestamptz),
  public.marquer_controle_brief(bigint, text, text, timestamptz),
  public.controles_brief_recents(integer)
to service_role;

select cron.schedule('controle-brief', '30 * * * *', $$select public.declencher_controle_brief()$$);
