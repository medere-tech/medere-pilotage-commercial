import { createHmac } from 'node:crypto';

/*
 * Hachage des numéros appelés (ADR-006) : HMAC-SHA256 du numéro normalisé au
 * format E.164, avec le secret PHONE_HASH_SECRET. Le numéro en clair n'est
 * jamais stocké ni journalisé ; seul le haché sert au dédoublonnage (règle C3),
 * aux contacts uniques et, plus tard, au rapprochement avec la table Clients.
 * Crypto natif de Node, sans dépendance.
 */

const LONGUEUR_MIN_SECRET = 32;

/** E.164 : « + » puis 8 à 15 chiffres (Recommandation UIT-T E.164 : 15 chiffres au plus). */
const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Numéro au format international, tel que le rendent Aircall (« +33 6 12 … »),
 * Flunter (« +336… ») ou HubSpot → E.164 (« +336… »). Les séparateurs usuels
 * (espace, point, tiret, parenthèses) sont retirés et le préfixe « 00 » vaut « + ».
 * Un numéro national (sans indicatif), « anonymous » ou illisible rend null :
 * on ne devine jamais un indicatif.
 */
export function normaliserE164(brut: unknown): string | null {
  if (typeof brut !== 'string') return null;
  let n = brut.trim().replace(/[\s.\-()]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  return E164.test(n) ? n : null;
}

/** Rend la fonction de hachage ; refuse un secret absent ou trop court (le message ne recopie jamais sa valeur). */
export function creerHacheurNumeros(secret: string | undefined): (brut: unknown) => string | null {
  const cle = secret?.trim() ?? '';
  if (!cle) throw new Error('variable d’environnement PHONE_HASH_SECRET absente ou vide');
  if (cle.length < LONGUEUR_MIN_SECRET) {
    throw new Error(`variable d’environnement PHONE_HASH_SECRET : au moins ${LONGUEUR_MIN_SECRET} caractères attendus`);
  }
  return (brut) => {
    const numero = normaliserE164(brut);
    return numero === null ? null : createHmac('sha256', cle).update(numero, 'utf8').digest('hex');
  };
}
