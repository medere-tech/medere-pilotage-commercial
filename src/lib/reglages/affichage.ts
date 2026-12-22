import { formaterEuros, formaterHeure, formaterJour, formaterReglage } from '@/lib/format/affichage';

import { champDuReglage, valeurFormulaire } from './validation';

const SINGULIERS: Record<string, string> = { jours: 'jour', 'jours ouvrés': 'jour ouvré', heures: 'heure', secondes: 'seconde' };

/** Valeur lisible d'un réglage (journal, page Alertes) : « 9h 00 », « dimanche 01/02 », ou nombre et unité. Mise en forme seule. */
export function afficherValeurReglage(valeur: string, unite: string): string {
  const champ = champDuReglage({ unite });
  if (champ?.type === 'time') return formaterHeure(valeurFormulaire({ valeur, unite }));
  if (champ?.type === 'date') return formaterJour(valeurFormulaire({ valeur, unite }));
  if (unite === 'euros') return formaterEuros(valeur);
  if (Number(valeur) === 1 && unite in SINGULIERS) return `1 ${SINGULIERS[unite]}`;
  return `${formaterReglage(valeur)} ${champ?.type === 'number' ? champ.suffixe : unite}`.trim();
}
