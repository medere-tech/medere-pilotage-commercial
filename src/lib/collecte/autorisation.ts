import { createHash, timingSafeEqual } from 'node:crypto';

function empreinte(valeur: string): Buffer {
  return createHash('sha256').update(valeur, 'utf8').digest();
}

/**
 * Vrai si l'en-tête `Authorization` vaut exactement `Bearer <CRON_SECRET>` (ADR-003).
 * Comparaison à temps constant sur des empreintes de même longueur : la durée de
 * la réponse ne renseigne ni sur la longueur ni sur le début du secret.
 */
export function estAppelCronAutorise(authorization: string | null, cronSecret: string): boolean {
  if (!cronSecret || !authorization) return false;
  return timingSafeEqual(empreinte(authorization), empreinte(`Bearer ${cronSecret}`));
}
