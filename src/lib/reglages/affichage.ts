import { formaterReglage } from '@/lib/format/affichage';

import { champDuReglage, valeurFormulaire } from './validation';

/** Valeur lisible d'un réglage (journal) : HH:MM, JJ/MM/AAAA, ou nombre et unité. Mise en forme seule. */
export function afficherValeurReglage(valeur: string, unite: string): string {
  const champ = champDuReglage({ unite });
  if (champ?.type === 'time') return valeurFormulaire({ valeur, unite });
  if (champ?.type === 'date') return valeurFormulaire({ valeur, unite }).split('-').reverse().join('/');
  return `${formaterReglage(valeur)} ${champ?.type === 'number' ? champ.suffixe : unite}`.trim();
}
