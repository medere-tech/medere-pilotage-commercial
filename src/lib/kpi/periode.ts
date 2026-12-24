import { formaterJour } from '../format/affichage.ts';
import { decalerJour } from '../temps/paris.ts';

/*
 * Période de la vue détaillée (lot 8 ter), lue dans l'adresse de la page. Aucun calcul
 * d'indicateur : ce module choisit seulement les dates données aux fonctions SQL. Jours de
 * Paris, AAAA-MM-JJ (comparables comme du texte).
 */
export type PeriodeKpi = 'semaine' | 'mois' | '90_jours' | 'personnalisee';
/** Ce que reçoivent les fonctions SQL : « personnalisee » va de `du` à `jour`, inclus. */
export type DemandePeriode = { periode: PeriodeKpi; jour: string; du: string | null };
export type ClePeriode = 'semaine' | 'semaine_precedente' | 'mois' | 'mois_precedent' | '90_jours' | 'personnalisee';

/** Historique disponible, rendu par historique_kpi ; null : rien en base. */
export type Historique = { debutVentes: string | null; debutAppels: string | null; dureeMaxJours: number };

export type PeriodeChoisie = {
  cle: ClePeriode;
  demande: DemandePeriode;
  /** Jour du mois à lire pour le variable estimé si la période est un mois (entier, ou en cours à date) ; sinon null. */
  mois: string | null;
};

export const PERIODES: { cle: ClePeriode; libelle: string }[] = [
  { cle: 'semaine', libelle: 'Cette semaine' },
  { cle: 'mois', libelle: 'Ce mois' },
  { cle: '90_jours', libelle: '90 jours' },
  { cle: 'semaine_precedente', libelle: 'Semaine précédente' },
  { cle: 'mois_precedent', libelle: 'Mois précédent' },
  { cle: 'personnalisee', libelle: 'Dates libres' },
];

type Parametre = string | string[] | undefined;
export type LecturePeriode = { ok: true; periode: PeriodeChoisie } | { ok: false; message: string };

function dateReelle(v: Parametre): string | null {
  if (typeof v !== 'string') return null;
  try {
    return decalerJour(v, 0);
  } catch {
    return null; // date impossible ou mal écrite : refusée avec un message à l'écran
  }
}

const premierDuMois = (jour: string) => `${jour.slice(0, 8)}01`;

/** Mois couvert exactement par la période : entier, ou du 1er à aujourd'hui pour le mois en cours. */
function moisCouvert(du: string, au: string, aujourdhui: string): string | null {
  if (du !== premierDuMois(du) || au.slice(0, 7) !== du.slice(0, 7)) return null;
  return au === aujourdhui || decalerJour(au, 1).slice(0, 7) !== au.slice(0, 7) ? au : null;
}

function personnalisee(saisieDu: Parametre, saisieAu: Parametre, aujourdhui: string, h: Historique | null): LecturePeriode {
  const refus = (message: string): LecturePeriode => ({ ok: false, message });
  if (h === null || h.debutVentes === null) return refus('L’historique disponible n’a pas pu être lu : la période personnalisée ne peut pas être vérifiée pour l’instant.');
  const du = dateReelle(saisieDu);
  const au = dateReelle(saisieAu);
  if (du === null || au === null) return refus('Choisir deux dates valides : une date de début et une date de fin.');
  if (du > au) return refus('La date de début doit être avant la date de fin, ou le même jour.');
  if (au > aujourdhui) return refus('La date de fin ne peut pas être plus tard qu’aujourd’hui.');
  if (du < h.debutVentes) return refus(`Les ventes ne sont complètes que depuis le ${formaterJour(h.debutVentes, aujourdhui.slice(0, 4))} : choisir une date de début à partir de ce jour.`);
  if (decalerJour(du, h.dureeMaxJours - 1) < au) return refus(`La période est trop longue : ${h.dureeMaxJours} jours au plus.`);
  return { ok: true, periode: { cle: 'personnalisee', demande: { periode: 'personnalisee', jour: au, du }, mois: moisCouvert(du, au, aujourdhui) } };
}

/** Paramètres de l'adresse → période. Sans paramètre, ou clé inconnue : mois en cours. */
export function lirePeriode(parametres: Record<string, Parametre>, aujourdhui: string, historique: Historique | null): LecturePeriode {
  const pret = (cle: ClePeriode, periode: PeriodeKpi, jour: string, mois: string | null): LecturePeriode => ({ ok: true, periode: { cle, demande: { periode, jour, du: null }, mois } });
  switch (parametres.periode) {
    case 'personnalisee':
      return personnalisee(parametres.du, parametres.au, aujourdhui, historique);
    case 'semaine':
      return pret('semaine', 'semaine', aujourdhui, null);
    case 'semaine_precedente':
      return pret('semaine_precedente', 'semaine', decalerJour(aujourdhui, -7), null);
    case 'mois_precedent': {
      const dernier = decalerJour(premierDuMois(aujourdhui), -1);
      return pret('mois_precedent', 'mois', dernier, dernier);
    }
    case '90_jours':
      return pret('90_jours', '90_jours', aujourdhui, null);
    default:
      return pret('mois', 'mois', aujourdhui, aujourdhui);
  }
}
