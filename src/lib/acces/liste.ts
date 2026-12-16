/**
 * Liste des personnes autorisées (ADR-004, amendée le 16/12/2026 par Déthié).
 *
 * - La liste est la variable d'environnement DASHBOARD_EMAILS (contrôle d'accès :
 *   « Où se règle quoi », CLAUDE.md), adresses séparées par des virgules. Elle n'est
 *   jamais écrite dans le dépôt.
 * - Un email est autorisé seulement s'il est dans la liste ET se termine par
 *   « @ » + DOMAINE_AUTORISE : une adresse d'un autre domaine saisie par erreur dans
 *   la variable reste refusée.
 * - Comparaison sans casse ni espaces autour.
 * - Variable absente ou vide : liste vide, personne n'entre (fail-closed).
 *
 * La liste est relue à chaque requête : retirer une adresse de la variable (puis
 * redéployer, Vercel ne relit ses variables qu'au déploiement) refuse la session
 * encore valide de cette personne dès sa requête suivante.
 */
export const DOMAINE_AUTORISE = 'medere.fr';

function normaliser(email: string): string {
  return email.trim().toLowerCase();
}

export function lireListeAutorisee(env: Record<string, string | undefined>): string[] {
  return (env.DASHBOARD_EMAILS ?? '')
    .split(',')
    .map(normaliser)
    .filter((e) => e.length > 0);
}

export function estEmailAutorise(email: string | null | undefined, liste: readonly string[]): boolean {
  if (!email) return false;
  const e = normaliser(email);
  if (!e.endsWith(`@${DOMAINE_AUTORISE}`)) return false;
  return liste.includes(e);
}
