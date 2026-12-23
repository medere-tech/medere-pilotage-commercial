import { formaterEuros, formaterHeure, formaterJour, anneeCourante } from './affichage.ts';

/*
 * Motifs inscrits en base par le moteur d'alertes (journal, exécutions). Le journal ne se
 * réécrit pas : ses anciens textes sont remis en français courant ici, à l'affichage
 * seulement (codes internes, dates, heures, seuils, accords).
 */
const CODES: Record<string, string> = {
  aucun_jour_ecoule: 'aucun jour ouvré terminé dans la semaine',
  semaine_absente_n1: 'cette semaine n’existe pas l’année précédente',
  reference_non_couverte: 'les données de la période de référence sont incomplètes',
};

const deux = (n: number) => String(n).padStart(2, '0');
/** Heure stockée HHMM (900, 1200) → « 9 h 00 ». */
const heureHhmm = (hhmm: string) => formaterHeure(`${deux(Math.trunc(Number(hhmm) / 100))}:${deux(Number(hhmm) % 100)}`);

/** Accorde chaque « (s) » avec le dernier nombre qui le précède. */
function accords(texte: string): string {
  let nombre = 0;
  return texte.replace(/\d+|\(s\)/g, (m) => {
    if (m !== '(s)') {
      nombre = Number(m);
      return m;
    }
    return nombre > 1 ? 's' : '';
  });
}

export function motifLisible(brut: string, annee: string = anneeCourante()): string {
  const avecCodes = Object.entries(CODES).reduce((t, [code, clair]) => t.replaceAll(code, clair), brut);
  return accords(avecCodes)
    .replace(/\bde (\d{3,4}) à (\d{3,4}) exclu/g, (_, a: string, b: string) => `de ${heureHhmm(a)} à ${heureHhmm(b)} exclu`)
    .replace(/(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}:\d{2}))?/g, (_, j: string, m: string, a: string, h?: string) => {
      const jour = formaterJour(`${a}-${m}-${j}`, annee);
      return h ? `${jour} à ${formaterHeure(h)}` : jour;
    })
    .replace(/(\d+)\.(\d{2}) h\b/g, (_, e: string, d: string) => `${`${e}.${d}`.replace(/\.?0+$/, '').replace('.', ',')} h`)
    .replace(/(-?\d+\.\d{2}) €/g, (_, m: string) => formaterEuros(m));
}
