-- Lot 3 : planification de la collecte Flunter, lue à sa source (ADR-001 et
-- ADR-003 amendées le 10/12/2026). HubSpot n'est plus collecté chaque heure :
-- il ne sert plus qu'à la reprise unique de l'historique Aircall (D2), lancée à
-- la main. La tâche « collecte-hubspot » est retirée, « collecte-flunter » créée.
--
-- AUCUN SECRET NI AUCUNE ADRESSE ICI (voir la migration de planification du lot 1).
-- Idempotente, rejouable sans effet : la tâche HubSpot n'est retirée que si elle
-- existe (cron.unschedule échoue sur une tâche absente), la fonction est
-- « create or replace », et cron.schedule remplace une tâche de même nom.

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'collecte-hubspot';

create or replace function public.declencher_collecte(p_source text) returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if p_source not in ('airtable', 'aircall', 'flunter') then
    raise exception 'declencher_collecte : source inconnue « % »', p_source;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'collecte_url_base';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'declencher_collecte(%) : secret Vault collecte_url_base ou cron_secret absent', p_source;
  end if;

  return net.http_post(
    url := rtrim(v_url, '/') || '/api/collecte/' || p_source,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 300000
  );
end;
$$;

-- Seul le propriétaire (postgres, qui exécute les tâches pg_cron) peut l'appeler.
revoke all on function public.declencher_collecte(text) from public, anon, authenticated, service_role;

select cron.schedule('collecte-flunter', '0 * * * *', $$select public.declencher_collecte('flunter')$$);
