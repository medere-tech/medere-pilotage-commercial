/**
 * Écran des réglages (lot 7, Q27) : type de chaque champ selon l'unité du réglage, et
 * validation côté serveur identique aux contraintes de la table reglages :
 * - reglages_valeur_check (lot 2) : valeur >= 0 ; colonne numeric(12,2) : deux décimales
 *   au plus, moins de 10^10 ;
 * - reglages_date_check (lot 4) : « date (AAAAMMJJ) » = date réelle ;
 * - reglages_heure_check, reglages_pct_check, reglages_jours_check, reglages_heures_check
 *   (lot 5) : heure HHMM réelle ; % <= 100 ; jours entiers >= 1 ; heures > 0 ;
 * - reglages_fenetre_brief (lot 5 bis, C20) : fin du brief strictement après son début ;
 * - reglages_journee (lot 9.1a) : fin de journée strictement après son début ;
 * - reglages_nombre_check (lot 9.3.1a) : contacts et devis entiers >= 1.
 * La base reste le dernier rempart : une contrainte non reproduite ici refuserait
 * l'enregistrement en entier (src/lib/reglages/enregistrer.ts).
 */
import { formaterHeure } from '../format/affichage.ts';

export type Reglage = { cle: string; valeur: string; unite: string; libelle: string; modifieLe: string };

export type Champ =
  | { type: 'number'; min: string; max?: string; step: string; suffixe: string }
  | { type: 'time' }
  | { type: 'date' };

const HEURE = 'heure (HHMM)';
const DATE = 'date (AAAAMMJJ)';

export function champDuReglage(r: Pick<Reglage, 'unite'>): Champ | null {
  switch (r.unite) {
    case 'euros':
      return { type: 'number', min: '0', step: '0.01', suffixe: '€' };
    case '%':
      return { type: 'number', min: '0', max: '100', step: '0.01', suffixe: '%' };
    case 'jours':
    case 'jours ouvrés':
    case 'contacts':
    case 'devis':
      return { type: 'number', min: '1', step: '1', suffixe: r.unite };
    case 'heures':
      return { type: 'number', min: '0.01', step: '0.01', suffixe: 'heures' };
    case 'secondes':
      return { type: 'number', min: '0', step: '0.01', suffixe: 'secondes' };
    case HEURE:
      return { type: 'time' };
    case DATE:
      return { type: 'date' };
    default:
      return null;
  }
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
const DATE_SAISIE = /^(\d{4})-(\d{2})-(\d{2})$/;

type Resultat = { ok: true; valeur: number } | { ok: false; erreur: string };

export function lireNombre(saisie: string): Resultat {
  const t = saisie.replace(/[\s  ]/g, '').replace(',', '.');
  if (!NOMBRE.test(t) || Number(t) >= 1e10) return { ok: false, erreur: 'Nombre positif ou nul, deux décimales au plus.' };
  return { ok: true, valeur: Number(t) };
}

function valider(unite: string, saisie: string): Resultat {
  if (unite === HEURE) {
    const m = HEURE_SAISIE.exec(saisie.trim());
    return m ? { ok: true, valeur: Number(m[1]) * 100 + Number(m[2]) } : { ok: false, erreur: `Heure attendue, de ${formaterHeure('00:00')} à ${formaterHeure('23:59')}.` };
  }
  if (unite === DATE) {
    const m = DATE_SAISIE.exec(saisie.trim());
    const [a, mo, j] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    const d = new Date(Date.UTC(a, mo - 1, j));
    const reelle = m !== null && a >= 1 && d.getUTCFullYear() === a && d.getUTCMonth() === mo - 1 && d.getUTCDate() === j;
    return reelle ? { ok: true, valeur: a * 10000 + mo * 100 + j } : { ok: false, erreur: 'Date réelle attendue (jour, mois, année).' };
  }
  if (champDuReglage({ unite }) === null) return { ok: false, erreur: 'Ce réglage n’est pas modifiable ici.' };
  const n = lireNombre(saisie);
  if (!n.ok) return n;
  if (unite === '%' && n.valeur > 100) return { ok: false, erreur: 'Entre 0 et 100 %.' };
  if ((unite === 'jours' || unite === 'jours ouvrés') && (!Number.isInteger(n.valeur) || n.valeur < 1)) {
    return { ok: false, erreur: 'Nombre entier de jours, au moins 1.' };
  }
  if ((unite === 'contacts' || unite === 'devis') && (!Number.isInteger(n.valeur) || n.valeur < 1)) return { ok: false, erreur: `Nombre entier de ${unite}, au moins 1.` };
  if (unite === 'heures' && n.valeur <= 0) return { ok: false, erreur: 'Nombre d’heures strictement positif.' };
  return n;
}

export type Validation = { ok: true; valeurs: Record<string, number> } | { ok: false; erreurs: Record<string, string> };

export function validerSaisies(reglages: readonly Reglage[], saisies: Record<string, string | undefined>): Validation {
  const valeurs: Record<string, number> = {};
  const erreurs: Record<string, string> = {};
  for (const r of reglages) {
    const saisie = saisies[r.cle];
    // Unité inconnue de l'écran : affiché en lecture seule, jamais envoyé ni modifié ici.
    if (champDuReglage(r) === null && saisie === undefined) continue;
    if (saisie === undefined || saisie.trim() === '') {
      erreurs[r.cle] = 'Valeur absente.';
      continue;
    }
    const v = valider(r.unite, saisie);
    if (v.ok) valeurs[r.cle] = v.valeur;
    else erreurs[r.cle] = v.erreur;
  }
  /** La fin doit venir strictement après le début ; les deux peuvent changer ensemble. */
  const apres = (cleDebut: string, cleFin: string, message: string) => {
    const debut = valeurs[cleDebut];
    const fin = valeurs[cleFin];
    if (debut !== undefined && fin !== undefined && fin <= debut) erreurs[cleFin] = `${message} (${formaterHeure(valeurFormulaire({ valeur: String(debut), unite: HEURE }))}).`;
  };
  apres('heure_brief_matin', 'heure_fin_brief_matin', 'La fin de la fenêtre du brief doit être après son heure de début');
  apres('heure_debut_journee', 'heure_fin_journee', 'La fin de la journée doit être après son début');
  return Object.keys(erreurs).length > 0 ? { ok: false, erreurs } : { ok: true, valeurs };
}
