/**
 * Contrôle des réglages (lots 7 et 9.4a), refait côté serveur à chaque enregistrement : type de la valeur
 * selon l'unité, bornes raisonnables, fin après début. Les bornes sont plus étroites que les contraintes
 * de la table reglages (>= 0, deux décimales, heure et date réelles, % <= 100, entiers >= 1, heures > 0,
 * fenêtre du brief, journée de travail) ; la base refait les siennes et reste le dernier rempart.
 */
import { formaterEurosRonds, formaterHeure } from '../format/affichage.ts';

export type Reglage = { cle: string; valeur: string; unite: string; libelle: string; modifieLe: string };

export type Champ = { type: 'number'; suffixe: string } | { type: 'time' } | { type: 'date' };

const HEURE = 'heure (HHMM)';
const DATE = 'date (AAAAMMJJ)';

/** Bornes d'un nombre, comprises. `entier` : sans décimale. */
export type Bornes = { min: number; max: number; entier?: true };

const BORNES_UNITE: Record<string, Bornes> = {
  euros: { min: 1, max: 1_000_000 },
  '%': { min: 1, max: 100 },
  secondes: { min: 1, max: 300 },
  heures: { min: 1, max: 72 },
  jours: { min: 1, max: 365, entier: true },
  'jours ouvrés': { min: 1, max: 30, entier: true },
  contacts: { min: 1, max: 1000, entier: true },
  devis: { min: 1, max: 100, entier: true },
};
const BORNES_CLE: Record<string, Bornes> = {
  // Moyenne calculée sur 28 jours : au plus 20 jours ouvrés.
  jours_min_moyenne_activite: { min: 1, max: 20, entier: true },
};
export const BORNES_OBJECTIF = BORNES_UNITE.euros!;

const SUFFIXES: Record<string, string> = { euros: '€' };

/** Champ de l'écran selon l'unité ; null : unité inconnue de l'écran, lecture seule. */
export function champDuReglage(r: Pick<Reglage, 'unite'>): Champ | null {
  if (r.unite === HEURE) return { type: 'time' };
  if (r.unite === DATE) return { type: 'date' };
  return r.unite in BORNES_UNITE ? { type: 'number', suffixe: SUFFIXES[r.unite] ?? r.unite } : null;
}

function deux(n: number): string {
  return String(n).padStart(2, '0');
}

/** Valeur de la table → valeur du champ (HHMM → HH:MM, AAAAMMJJ → AAAA-MM-JJ). */
export function valeurFormulaire(r: Pick<Reglage, 'valeur' | 'unite'>): string {
  const n = Math.trunc(Number(r.valeur));
  if (r.unite === HEURE) return `${deux(Math.trunc(n / 100))}:${deux(n % 100)}`;
  if (r.unite === DATE) {
    const t = String(n);
    return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
  }
  return r.valeur.includes('.') ? r.valeur.replace(/\.?0+$/, '') : r.valeur;
}

const NOMBRE = /^\d{1,10}(\.\d{1,2})?$/;
const HEURE_SAISIE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_SAISIE = /^(20\d{2})-(\d{2})-(\d{2})$/;

/** « 13 000,5 » → 13000.5 ; null si ce n'est pas un nombre positif à deux décimales au plus. */
export function lireNombre(saisie: string): number | null {
  const t = saisie.replace(/\s/g, '').replace(',', '.');
  return NOMBRE.test(t) ? Number(t) : null;
}

/** Saisie → nombre de la table (« 09:30 » → 930), sans contrôle de bornes ; null si illisible. */
export function convertir(unite: string, saisie: string): number | null {
  if (unite === HEURE) {
    const m = HEURE_SAISIE.exec(saisie.trim());
    return m ? Number(m[1]) * 100 + Number(m[2]) : null;
  }
  if (unite === DATE) {
    const m = DATE_SAISIE.exec(saisie.trim());
    if (!m) return null;
    const [a, mo, j] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const d = new Date(Date.UTC(a, mo - 1, j));
    return d.getUTCMonth() === mo - 1 && d.getUTCDate() === j ? a * 10000 + mo * 100 + j : null;
  }
  return lireNombre(saisie);
}

const borne = (n: number) => formaterEurosRonds(`${n}.00`).replace(/\s€$/, '');
const messageBornes = (b: Bornes) => `Saisissez un nombre ${b.entier ? 'entier ' : ''}entre ${borne(b.min)} et ${borne(b.max)}.`;

/** Nombre dans ses bornes, ou le message à écrire sous le champ. */
export function lireBorne(saisie: string, b: Bornes): number | string {
  const n = lireNombre(saisie);
  return n === null || n < b.min || n > b.max || (b.entier && !Number.isInteger(n)) ? messageBornes(b) : n;
}

function lireReglage(r: Pick<Reglage, 'cle' | 'unite'>, saisie: string): number | string {
  if (r.unite === HEURE) return convertir(HEURE, saisie) ?? `Saisissez une heure entre ${formaterHeure('00:00')} et ${formaterHeure('23:59')}.`;
  if (r.unite === DATE) return convertir(DATE, saisie) ?? 'Date attendue (jour, mois, année).';
  const b = BORNES_CLE[r.cle] ?? BORNES_UNITE[r.unite];
  return b ? lireBorne(saisie, b) : 'Ce réglage n’est pas modifiable ici.';
}

/** Deux heures qui vont ensemble : la fin strictement après le début, l'une ou l'autre pouvant venir de la base. */
const PAIRES = [
  ['heure_brief_matin', 'heure_fin_brief_matin', 'La fin de l’envoi du brief doit être après son heure de début'],
  ['heure_debut_journee', 'heure_fin_journee', 'La fin de la journée doit être après son début'],
] as const;

/** Saisies par clé → nombres de la table et erreurs. Seules les clés envoyées sont contrôlées. */
export function validerReglages(reglages: readonly Reglage[], saisies: Record<string, string>): { valeurs: Record<string, number>; erreurs: Record<string, string> } {
  const valeurs: Record<string, number> = {};
  const erreurs: Record<string, string> = {};
  const parCle = new Map(reglages.map((r) => [r.cle, r]));
  for (const [cle, saisie] of Object.entries(saisies)) {
    const r = parCle.get(cle);
    const lu = r ? lireReglage(r, saisie) : 'Réglage inconnu : rechargez la page.';
    if (typeof lu === 'number') valeurs[cle] = lu;
    else erreurs[cle] = lu;
  }
  for (const [cleDebut, cleFin, message] of PAIRES) {
    if (cleDebut in erreurs || cleFin in erreurs || !(cleDebut in valeurs || cleFin in valeurs)) continue;
    const de = (cle: string) => valeurs[cle] ?? (parCle.has(cle) ? Number(parCle.get(cle)!.valeur) : undefined);
    const [debut, fin] = [de(cleDebut), de(cleFin)];
    if (debut === undefined || fin === undefined || fin > debut) continue;
    erreurs[cleFin in valeurs ? cleFin : cleDebut] = `${message} (${formaterHeure(valeurFormulaire({ valeur: String(debut), unite: HEURE }))}).`;
  }
  return { valeurs, erreurs };
}
