/**
 * Contrat d'environnement du serveur. Les valeurs ne sont jamais recopiées dans
 * un message d'erreur : seul le nom de la variable fautive y figure.
 *
 * Clés Supabase au nouveau format (docs Supabase, « Migrating to publishable and
 * secret API keys ») : `sb_secret_…` côté serveur. La clé publiable
 * (`SUPABASE_PUBLISHABLE_KEY`) n'est pas lue : le navigateur n'accède jamais à la
 * base (ADR-002).
 */
export type EnvironnementServeur = {
  supabaseUrl: string;
  supabaseSecretKey: string;
  cronSecret: string;
};

export class ErreurEnvironnement extends Error {
  override name = 'ErreurEnvironnement';
}

const LONGUEUR_MIN_CRON_SECRET = 32;

function exiger(env: Record<string, string | undefined>, nom: string): string {
  const valeur = env[nom]?.trim();
  if (!valeur) throw new ErreurEnvironnement(`variable d’environnement ${nom} absente ou vide`);
  return valeur;
}

export function lireEnvironnementServeur(env: Record<string, string | undefined>): EnvironnementServeur {
  const supabaseUrl = exiger(env, 'SUPABASE_URL');
  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw new ErreurEnvironnement('variable d’environnement SUPABASE_URL : URL invalide');
  }
  if (url.protocol !== 'https:') throw new ErreurEnvironnement('variable d’environnement SUPABASE_URL : https exigé');

  if (!env.SUPABASE_SECRET_KEY?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    throw new ErreurEnvironnement(
      'variable d’environnement SUPABASE_SERVICE_ROLE_KEY renommée : la déclarer sous le nom SUPABASE_SECRET_KEY',
    );
  }
  const supabaseSecretKey = exiger(env, 'SUPABASE_SECRET_KEY');
  if (!supabaseSecretKey.startsWith('sb_secret_')) {
    throw new ErreurEnvironnement('variable d’environnement SUPABASE_SECRET_KEY : clé secrète au format sb_secret_ attendue');
  }

  const cronSecret = exiger(env, 'CRON_SECRET');
  if (cronSecret.length < LONGUEUR_MIN_CRON_SECRET) {
    throw new ErreurEnvironnement(
      `variable d’environnement CRON_SECRET : au moins ${LONGUEUR_MIN_CRON_SECRET} caractères attendus`,
    );
  }

  return { supabaseUrl, supabaseSecretKey, cronSecret };
}

/**
 * Jeton Airtable (lecture seule, scopes data.records:read et schema.bases:read),
 * lu par la seule collecte Airtable, au moment de la collecte : l'accueil et les
 * écrans n'en dépendent pas.
 */
export function lireJetonAirtable(env: Record<string, string | undefined>): string {
  return exiger(env, 'AIRTABLE_TOKEN');
}
