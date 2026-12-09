-- Planification horaire de la collecte (ADR-003) : une tâche pg_cron par source
-- appelle, par pg_net, POST /api/collecte/<source> du serveur Vercel.
--
-- AUCUN SECRET NI AUCUNE ADRESSE ICI. À chaque exécution, la tâche lit dans
-- Supabase Vault :
--   * `collecte_url_base` : adresse de production Vercel ;
--   * `cron_secret`       : même valeur que la variable CRON_SECRET de Vercel.
-- Ces deux secrets sont créés à la main dans Vault, après le premier
-- déploiement (docs/mise-en-service.md, §3). Tant qu'ils manquent, chaque
-- exécution échoue de façon visible dans cron.job_run_details, sans rien envoyer.
--
-- Idempotente : extensions « if not exists », fonction « create or replace »,
-- et cron.schedule remplace une tâche de même nom (Supabase, « Cron Quickstart »).
-- Non exécutable par les tests locaux (PGlite n'a ni pg_cron, ni pg_net, ni
-- Vault) : risque consigné dans ADR-003, vérification dans la vraie base au §3.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create extension if not exists pg_net;

create or replace function public.declencher_collecte(p_source text) returns bigint
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if p_source not in ('airtable', 'aircall', 'hubspot') then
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
    timeout_milliseconds := 30000
  );
end;
$$;

-- Seul le propriétaire (postgres, qui exécute les tâches pg_cron) peut l'appeler.
revoke all on function public.declencher_collecte(text) from public, anon, authenticated, service_role;

-- Une tâche par source, à la minute 0 de chaque heure, 7 jours sur 7 (règle C9).
-- Indépendantes : l'échec de l'une n'empêche pas les autres (ADR-003).
select cron.schedule('collecte-airtable', '0 * * * *', $$select public.declencher_collecte('airtable')$$);
select cron.schedule('collecte-aircall', '0 * * * *', $$select public.declencher_collecte('aircall')$$);
select cron.schedule('collecte-hubspot', '0 * * * *', $$select public.declencher_collecte('hubspot')$$);
