/*
 * Mise en forme pour l'écran, en français. Aucun calcul d'indicateur : les
 * montants arrivent exacts de la base, en texte à deux décimales.
 */
import { heureParis, jourParis } from '../temps/paris.ts';

/** Espace insécable : un montant, une heure ou une durée ne se coupe jamais en fin de ligne. */
const INSECABLE = '\u00a0';

/**
 * Écriture de la maquette : espace insécable partout et vrai signe moins. L'espace fine que rend Intl n'existe
 * pas dans la police du site : le navigateur en prendrait une autre pour ce seul caractère.
 */
const soigner = (texte: string) => texte.replace(/[\u202f\u2009 ]/g, INSECABLE).replace(/^-/, '\u2212');

const EUROS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EUROS_RONDS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

const MONTANT = /^-?\d+\.\d{2}$/;

/** « 12345.60 » → « 12 345,60 € ». */
export function formaterEuros(montant: string): string {
  if (!MONTANT.test(montant)) throw new Error(`formaterEuros : montant « ${montant} » illisible`);
  return soigner(EUROS.format(Number(montant)));
}

/** « 57200.00 » → « 57 200 € » : objectifs, colonnes et graphiques où la maquette écrit l'euro sans centimes. */
export function formaterEurosRonds(montant: string): string {
  if (!MONTANT.test(montant)) throw new Error(`formaterEurosRonds : montant « ${montant} » illisible`);
  return soigner(EUROS_RONDS.format(Number(montant))).replace(/^\u2212(?=0\D)/, '');
}

/** 1234 → « 1 234 ». */
export function formaterNombre(n: number): string {
  return soigner(NOMBRE.format(n));
}

// Un jour AAAA-MM-JJ n'a pas d'heure : on le place à midi UTC et on formate en UTC,
// pour qu'aucun fuseau ne le fasse glisser d'un jour.
function midiUtc(jour: string): Date {
  return new Date(`${jour}T12:00:00Z`);
}

const JOUR = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit' });

/** Année en cours à Paris : les dates de cette année s'affichent sans année. */
export function anneeCourante(): string {
  return jourParis(new Date()).slice(0, 4);
}

/** « 2026-12-21 » → « lundi 21/12 » ; l'année est écrite quand ce n'est pas l'année en cours (« lundi 22/12/2025 »). */
export function formaterJour(jour: string, annee: string = anneeCourante()): string {
  const texte = JOUR.format(midiUtc(jour));
  return jour.slice(0, 4) === annee ? texte : `${texte}/${jour.slice(0, 4)}`;
}

const HEURE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

/** « 11:41 » ou « 11:41:05 » → « 11 h 41 », espaces insécables (jamais de secondes). */
export function formaterHeure(heure: string): string {
  const m = HEURE.exec(heure);
  if (!m) throw new Error(`formaterHeure : heure « ${heure} » illisible`);
  return [Number(m[1]), 'h', m[2]].join(INSECABLE);
}

/** Instant → « mardi 22/12 à 9 h 10 », heure de Paris (règle C5), quel que soit le fuseau de la machine. */
export function formaterInstant(instant: Date, annee: string = anneeCourante()): string {
  return `${formaterJour(jourParis(instant), annee)} à ${formaterHeure(heureParis(instant))}`;
}

/** Secondes entières → « 45 s », « 9 min 15 s », « 1 h 02 min ». Mise en forme seule : la durée vient de la base. */
export function formaterDuree(secondes: number): string {
  if (!Number.isInteger(secondes) || secondes < 0) throw new Error(`formaterDuree : durée « ${secondes} » illisible`);
  const deux = (n: number) => String(n).padStart(2, '0');
  if (secondes < 60) return [secondes, 's'].join(INSECABLE);
  if (secondes < 3600) return [Math.floor(secondes / 60), 'min', deux(secondes % 60), 's'].join(INSECABLE);
  return [Math.floor(secondes / 3600), 'h', deux(Math.floor((secondes % 3600) / 60)), 'min'].join(INSECABLE);
}

/** Secondes entières → « 2 h 48 », « 0 h 52 » : durées de la maquette, comme une heure. Mise en forme seule. */
export function formaterDureeHeures(secondes: number): string {
  if (!Number.isInteger(secondes) || secondes < 0) throw new Error(`formaterDureeHeures : durée « ${secondes} » illisible`);
  return [Math.floor(secondes / 3600), 'h', String(Math.floor((secondes % 3600) / 60)).padStart(2, '0')].join(INSECABLE);
}

/** Écart en euros avec son signe : « 200.00 » → « +200,00 € », « -59.00 » → « −59,00 € », « 0.00 » → « 0,00 € ». */
export function formaterEcartEuros(montant: string): string {
  const texte = formaterEuros(montant);
  return Number(montant) > 0 ? `+${texte}` : texte;
}

const UNE_DECIMALE = /^-?\d+\.\d$/;

/** Valeur à une décimale venue de la base : « 0.8 » → « 0,8 ». */
export function formaterDecimale(valeur: string): string {
  if (!UNE_DECIMALE.test(valeur)) throw new Error(`formaterDecimale : valeur « ${valeur} » illisible`);
  return soigner(valeur.replace('.', ','));
}

/** Pourcentage venu de la base : « 38.3 » → « 38,3 % ». */
export function formaterPct(pct: string): string {
  return `${formaterDecimale(pct)}${INSECABLE}%`;
}

/** Même valeur arrondie à l'entier, là où la maquette n'écrit pas de décimale : « 38.3 » → « 38 % ». */
export function formaterPctRond(pct: string): string {
  if (!UNE_DECIMALE.test(pct)) throw new Error(`formaterPctRond : pourcentage « ${pct} » illisible`);
  return `${soigner(String(Math.round(Number(pct)) || 0))}${INSECABLE}%`;
}

/** Écart en pourcentage avec son signe : « 45.4 » → « +45,4 % ». */
export function formaterEcartPct(pct: string): string {
  if (!UNE_DECIMALE.test(pct)) throw new Error(`formaterEcartPct : pourcentage « ${pct} » illisible`);
  return `${Number(pct) > 0 ? '+' : ''}${formaterPct(pct)}`;
}

/** Valeur de réglage venue de la base (numeric(12,2)) : « 120.00 » → « 120 », « 5.50 » → « 5,5 ». Mise en forme seule. */
export function formaterReglage(valeur: string): string {
  if (!MONTANT.test(valeur)) throw new Error(`formaterReglage : valeur « ${valeur} » illisible`);
  return valeur.replace(/\.?0+$/, '').replace('.', ',');
}
