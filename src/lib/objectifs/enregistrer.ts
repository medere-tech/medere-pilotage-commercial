import { ecrire, refus, type EtatAbsence } from '../absences/enregistrer';
import { accorder } from '../format/accords';

import type { DepotObjectifs } from './depot-objectifs';
import { moisDemande, validerObjectifs } from './validation';

/** Même forme que l'état des formulaires d'absence : statut, message, erreurs et saisies rendues. */
export type EtatObjectifs = EtatAbsence;

type Entree = { auteur: string; saisies: Record<string, string>; depot: DepotObjectifs };

const MOIS_ILLISIBLE = { mois: 'Mois attendu : choisissez-le dans la liste.' };

/**
 * Ajout et modification (C35) : tout est validé avant la première écriture. Chaque objectif est
 * une écriture journalisée ; si la base en refuse une, on s'arrête et on dit ce qui est déjà
 * enregistré, sans jamais laisser croire que tout l'est.
 */
export async function enregistrerObjectifs({ auteur, saisies, depot }: Entree): Promise<EtatObjectifs> {
  const mois = moisDemande(saisies.mois);
  if (mois === null) return refus(saisies, MOIS_ILLISIBLE);
  const v = validerObjectifs(saisies, await depot.lister(mois));
  if (!v.ok) return refus(saisies, v.erreurs);
  if (v.changements.length === 0) return { statut: 'enregistre', message: 'Aucun changement à enregistrer.', erreurs: {}, saisies: {} };
  let faits = 0;
  const etat = await ecrire(`objectifs de ${saisies.mois}`, saisies, `${accorder(v.changements.length, 'objectif enregistré', 'objectifs enregistrés')}.`, async () => {
    for (const c of v.changements) {
      await depot.enregistrer(auteur, c.commercialRecordId, mois, c.montant);
      faits += 1;
    }
  });
  if (etat.statut !== 'refuse' || faits === 0) return etat;
  const nom = v.changements[faits]!.nom ?? 'Sans nom';
  return { ...etat, message: `${accorder(faits, 'objectif enregistré', 'objectifs enregistrés')} sur ${v.changements.length}. La base a refusé celui de ${nom} : enregistrez à nouveau.` };
}

/** Suppression : la base dit si l'objectif n'existe plus. */
export async function supprimerObjectif({ auteur, saisies, depot }: Entree): Promise<EtatObjectifs> {
  const mois = moisDemande(saisies.mois);
  if (mois === null) return refus(saisies, MOIS_ILLISIBLE);
  const objectif = (await depot.lister(mois)).find((o) => o.commercialRecordId === saisies.commercial);
  if (!objectif || objectif.montant === null) return refus(saisies, { commercial: 'Objectif introuvable : rechargez la page.' });
  return ecrire(`suppression de l’objectif ${saisies.mois} de ${objectif.commercialRecordId}`, saisies, `Objectif supprimé : ${objectif.nom ?? 'sans nom'}.`, () => depot.supprimer(auteur, objectif.commercialRecordId, mois));
}
