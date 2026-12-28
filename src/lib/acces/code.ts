/*
 * Réglages du code de connexion, lus dans Supabase par Déthié le 29/12/2026 (Authentication, Sign In /
 * Providers, Email). SEUL endroit du code où ils sont écrits : textes, cases et contrôle en découlent.
 * Où les vérifier et que faire s'ils changent : docs/mise-en-service.md, §8.1.
 */
/** « Email OTP Expiration ». Vaut pour le code et pour le lien. */
export const VALIDITE_SECONDES = 3600;
/** « Email OTP Length ». */
export const LONGUEUR_CODE = 8;

export function dureeEnClair(secondes: number): string {
  if (secondes % 3600 === 0) return secondes === 3600 ? 'une heure' : `${secondes / 3600} heures`;
  const minutes = Math.floor(secondes / 60);
  return `${minutes} ${minutes > 1 ? 'minutes' : 'minute'}`;
}
export const DUREE_VALIDITE = dureeEnClair(VALIDITE_SECONDES);

export const CASES_VIDES: readonly string[] = Array<string>(LONGUEUR_CODE).fill('');

/** Place les chiffres saisis ou collés. Un code entier remplit toutes les cases, quelle que soit la case de départ. */
export function repartirChiffres(cases: readonly string[], depart: number, saisie: string): { cases: string[]; suivante: number } {
  const chiffres = saisie.replace(/\D/g, '').slice(0, LONGUEUR_CODE);
  const debut = chiffres.length === LONGUEUR_CODE ? 0 : depart;
  return {
    cases: cases.map((c, i) => chiffres[i - debut] ?? c),
    suivante: Math.min(debut + chiffres.length, LONGUEUR_CODE - 1),
  };
}
