import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

export const DOSSIER_MIGRATIONS = join(process.cwd(), 'supabase', 'migrations');

/**
 * Reproduit ce que Supabase pose avant toute migration du projet, et qui
 * conditionne la sécurité :
 *  - les rôles `anon` et `authenticated` (ceux de l'API publique) et
 *    `service_role` (clé secrète, qui contourne la RLS) ;
 *  - les privilèges par défaut du schéma `public` : sur Supabase, toute table,
 *    séquence ou fonction créée par `postgres` est ouverte à ces trois rôles.
 *    Sans ce préambule, un oubli de `revoke` dans une migration passerait
 *    inaperçu ici et ouvrirait les données en production.
 */
const PREAMBULE_SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

/**
 * pg_cron, pg_net et Vault n'existent pas dans PGlite. On les remplace par des
 * doublures minimales qui ne reproduisent que ce que nos migrations utilisent :
 *  - `cron.schedule(nom, horaire, commande)` : upsert par nom (comportement
 *    documenté, Supabase « Cron Quickstart ») ; la commande n'est PAS exécutée
 *    à l'horaire, le test l'exécute lui-même ;
 *  - `net.http_post(...)` : enregistre la requête au lieu de l'envoyer ;
 *  - `vault.decrypted_secrets` : simple table nom → valeur.
 * Ce qui reste non testé ici (vrai déclenchement horaire, envoi HTTP, droits
 * réels de Vault) est vérifié dans la vraie base : docs/mise-en-service.md, §3.
 */
const DOUBLURES_EXTENSIONS = `
  create schema cron;
  create table cron.job (
    jobid bigint generated always as identity primary key,
    jobname text unique not null, schedule text not null, command text not null, active boolean not null default true
  );
  create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
    insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
    on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
    returning jobid;
  $$;

  create schema net;
  create table net.requetes_envoyees (
    id bigint generated always as identity primary key,
    url text, body jsonb, headers jsonb, timeout_milliseconds int
  );
  create function net.http_post(
    url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
    headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds int default 2000
  ) returns bigint language sql as $$
    insert into net.requetes_envoyees (url, body, headers, timeout_milliseconds)
    values (url, body, headers, timeout_milliseconds) returning id;
  $$;

  create schema vault;
  create table vault.decrypted_secrets (name text primary key, decrypted_secret text not null);
`;

/**
 * Les seules instructions qu'on retire d'une migration pour PGlite : l'activation
 * des extensions remplacées par les doublures ci-dessus. Toute autre ligne
 * `create extension` fait échouer le test, pour qu'une nouvelle extension ne
 * passe jamais inaperçue.
 */
const EXTENSIONS_DOUBLEES = [
  'create extension if not exists pg_cron with schema pg_catalog;',
  'create extension if not exists pg_net;',
];

function adapterPourPglite(fichier: string, sql: string): string {
  let adapte = sql;
  for (const instruction of EXTENSIONS_DOUBLEES) adapte = adapte.replace(instruction, `-- (PGlite) ${instruction}`);
  const restantes = adapte.split('\n').filter((l) => /^\s*create extension/i.test(l));
  if (restantes.length > 0) throw new Error(`migration ${fichier} : extension sans doublure de test : ${restantes.join(' ; ')}`);
  return adapte;
}

export function fichiersMigrations(): string[] {
  return readdirSync(DOSSIER_MIGRATIONS)
    .filter((nom) => nom.endsWith('.sql'))
    .sort();
}

/** Une base Postgres en mémoire, préparée comme Supabase, migrations appliquées dans l'ordre. */
export async function creerBaseMigree(): Promise<PGlite> {
  const base = new PGlite();
  await base.exec(PREAMBULE_SUPABASE);
  await base.exec(DOUBLURES_EXTENSIONS);
  for (const fichier of fichiersMigrations()) {
    try {
      await base.exec(adapterPourPglite(fichier, readFileSync(join(DOSSIER_MIGRATIONS, fichier), 'utf8')));
    } catch (erreur) {
      throw new Error(`migration ${fichier} : ${(erreur as Error).message}`, { cause: erreur });
    }
  }
  return base;
}

/** Exécute `requete` sous le rôle donné, puis revient au rôle d'origine. */
export async function sousRole<T>(base: PGlite, role: string, requete: () => Promise<T>): Promise<T> {
  await base.exec(`set role ${role}`);
  try {
    return await requete();
  } finally {
    await base.exec('reset role');
  }
}
