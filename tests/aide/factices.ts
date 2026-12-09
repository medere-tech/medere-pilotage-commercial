/*
 * Valeurs factices partagées par les tests. Faible entropie volontaire : elles
 * ont la forme exigée (longueur, préfixe) sans ressembler à un vrai secret, pour
 * que gitleaks ne les signale pas et qu'on ne les confonde jamais avec une clé.
 */
export const CRON_SECRET_FACTICE = 'cron-secret-factice-'.repeat(2);
export const AUTRE_CRON_SECRET_FACTICE = 'autre-secret-factice-'.repeat(2);
export const CLE_SECRETE_SUPABASE_FACTICE = 'sb_secret_factice_factice_factice';
export const CLE_PUBLIABLE_SUPABASE_FACTICE = 'sb_publishable_factice_factice';
export const CLE_ANCIEN_FORMAT_FACTICE = 'eyJ-ancien-format-jwt-factice';
export const URL_SUPABASE_FACTICE = 'https://projet-factice.supabase.co';
