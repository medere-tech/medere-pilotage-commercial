import type { DepotReglages } from './depot-reglages';
import { validerSaisies } from './validation';

/** État du formulaire des réglages, rendu par l'action serveur. */
export type EtatFormulaire = {
  statut: 'initial' | 'enregistre' | 'inchange' | 'refuse';
  message: string | null;
  erreurs: Record<string, string>;
  /** Saisies renvoyées après un refus, pour ne rien faire retaper. */
  saisies: Record<string, string>;
};

/**
 * Enregistre les réglages modifiés (lot 7). Validation côté serveur d'abord, sur les
 * réglages lus en base ; puis seules les valeurs changées partent à modifier_reglages(),
 * qui les applique toutes ou aucune et les journalise.
 */
export async function enregistrerReglages(p: { auteur: string; saisies: Record<string, string>; depot: DepotReglages }): Promise<EtatFormulaire> {
  const reglages = await p.depot.lire();
  const v = validerSaisies(reglages, p.saisies);
  if (!v.ok) {
    const n = Object.keys(v.erreurs).length;
    return {
      statut: 'refuse',
      message: n === 1 ? 'Rien n’a été enregistré : corrigez la valeur signalée.' : `Rien n’a été enregistré : corrigez les ${n} valeurs signalées.`,
      erreurs: v.erreurs,
      saisies: p.saisies,
    };
  }
  const changees: Record<string, number> = {};
  for (const r of reglages) {
    const nouvelle = v.valeurs[r.cle];
    if (nouvelle !== undefined && Number(r.valeur) !== nouvelle) changees[r.cle] = nouvelle;
  }
  if (Object.keys(changees).length === 0) return { statut: 'inchange', message: 'Aucune valeur modifiée.', erreurs: {}, saisies: {} };
  try {
    const faites = await p.depot.modifier(p.auteur, changees);
    const n = faites.length;
    return { statut: 'enregistre', message: n === 1 ? '1 réglage enregistré.' : `${n} réglages enregistrés.`, erreurs: {}, saisies: {} };
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(`réglages : enregistrement de ${Object.keys(changees).join(', ')} refusé par la base : ${texte}`);
    return {
      statut: 'refuse',
      message: `La base a refusé l’enregistrement, rien n’a été modifié (${texte}).`,
      erreurs: {},
      saisies: p.saisies,
    };
  }
}
