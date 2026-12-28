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

/** Variables absentes d'une source d'appels : la collecte s'inscrit « non configurée » (lot 3). */
export type VariablesAbsentes = { absentes: string[] };

function lireFacultatives<N extends string>(env: Record<string, string | undefined>, noms: readonly N[]): Record<N, string> | VariablesAbsentes {
  const valeurs = {} as Record<N, string>;
  const absentes: string[] = [];
  for (const nom of noms) {
    const valeur = env[nom]?.trim();
    if (valeur) valeurs[nom] = valeur;
    else absentes.push(nom);
  }
  return absentes.length > 0 ? { absentes } : valeurs;
}

/**
 * Clé de l'API Flunter (pleins pouvoirs probables : SMS, suppressions ; lue par la
 * seule collecte Flunter, côté serveur) et secret de hachage des numéros (ADR-006).
 * Absentes : rien n'est lu ni écrit, la collecte est « non configurée ».
 */
export function lireConfigFlunter(env: Record<string, string | undefined>): { cle: string; secretHachage: string } | VariablesAbsentes {
  const v = lireFacultatives(env, ['FLUNTER_API_KEY', 'PHONE_HASH_SECRET'] as const);
  return 'absentes' in v ? v : { cle: v.FLUNTER_API_KEY, secretHachage: v.PHONE_HASH_SECRET };
}

/** Identifiant et jeton de l'API Aircall (Q12 : clé pas encore fournie) et secret de hachage. */
export function lireConfigAircall(
  env: Record<string, string | undefined>,
): { id: string; jeton: string; secretHachage: string } | VariablesAbsentes {
  const v = lireFacultatives(env, ['AIRCALL_API_ID', 'AIRCALL_API_TOKEN', 'PHONE_HASH_SECRET'] as const);
  return 'absentes' in v ? v : { id: v.AIRCALL_API_ID, jeton: v.AIRCALL_API_TOKEN, secretHachage: v.PHONE_HASH_SECRET };
}

/**
 * Jeton du bot Slack (scopes `im:write` et `chat:write`, docs/mise-en-service.md) et
 * ID de membre Slack de la destinataire des alertes (lot 5). Absentes : l'envoi est
 * « non configuré », les alertes restent dans le journal et la page Alertes.
 */
export function lireConfigSlack(env: Record<string, string | undefined>): { jeton: string; destinataire: string } | VariablesAbsentes {
  const v = lireFacultatives(env, ['SLACK_BOT_TOKEN', 'SLACK_DESTINATAIRE_ID'] as const);
  return 'absentes' in v ? v : { jeton: v.SLACK_BOT_TOKEN, destinataire: v.SLACK_DESTINATAIRE_ID };
}

/**
 * Contrôle du brief (lot 9.5) : même jeton de bot, mais destinataire à part (la personne qui
 * supervise le dashboard). Aucun repli sur SLACK_DESTINATAIRE_ID, et le même identifiant dans
 * les deux est refusé : ce message ne part jamais vers la destinataire du brief.
 */
export function lireConfigControleBrief(env: Record<string, string | undefined>): { jeton: string; destinataire: string } | VariablesAbsentes {
  const v = lireFacultatives(env, ['SLACK_BOT_TOKEN', 'SLACK_SUPERVISION_ID'] as const);
  if ('absentes' in v) return v;
  if (v.SLACK_SUPERVISION_ID === env.SLACK_DESTINATAIRE_ID?.trim()) return { absentes: ['SLACK_SUPERVISION_ID'] };
  return { jeton: v.SLACK_BOT_TOKEN, destinataire: v.SLACK_SUPERVISION_ID };
}

/**
 * Connexion des personnes (lot 7, Supabase Auth) : URL du projet et clé publiable
 * (`sb_publishable_…`). La clé publiable n'est lue que par le serveur (aucune variable
 * NEXT_PUBLIC_) : le navigateur ne parle jamais à Supabase. Jamais la clé secrète, qui
 * contournerait la RLS pour une requête faite au nom d'une personne.
 */
export type EnvironnementAuth = { supabaseUrl: string; supabasePublishableKey: string };

export function lireEnvironnementAuth(env: Record<string, string | undefined>): EnvironnementAuth {
  const supabaseUrl = exiger(env, 'SUPABASE_URL');
  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw new ErreurEnvironnement('variable d’environnement SUPABASE_URL : URL invalide');
  }
  if (url.protocol !== 'https:') throw new ErreurEnvironnement('variable d’environnement SUPABASE_URL : https exigé');
  const supabasePublishableKey = exiger(env, 'SUPABASE_PUBLISHABLE_KEY');
  if (!supabasePublishableKey.startsWith('sb_publishable_')) {
    throw new ErreurEnvironnement('variable d’environnement SUPABASE_PUBLISHABLE_KEY : clé publiable au format sb_publishable_ attendue');
  }
  return { supabaseUrl, supabasePublishableKey };
}
