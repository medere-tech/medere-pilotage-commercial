'use client';

import { useActionState } from 'react';

import { formaterJour } from '@/lib/format/affichage';
import type { EtatJournee } from '@/lib/journees/enregistrer';
import type { Journee } from '@/lib/journees/validation';

import { ajouterJourneeAction, modifierJourneeAction, supprimerJourneeAction } from './actions-journees';
import { Message } from './message';

const INITIAL: EtatJournee = { statut: 'initial', message: null, erreurs: {}, saisies: {} };

/** Ajout d'une journée spéciale (C34) : date et libellé. Validation qui fait foi : serveur puis base. */
function Ajout() {
  const [etat, ajouter, enCours] = useActionState(ajouterJourneeAction, INITIAL);
  return (
    <form action={ajouter} className="formulaire formulaire-reglages" key={`${etat.statut}-${JSON.stringify(etat.saisies)}`}>
      <Message etat={etat} />
      <div className="champ">
        <label htmlFor="journee-jour">Date</label>
        <input id="journee-jour" name="jour" type="date" required defaultValue={etat.saisies.jour ?? ''} />
      </div>
      <div className="champ">
        <label htmlFor="journee-libelle">Libellé</label>
        <input id="journee-libelle" name="libelle" type="text" required autoComplete="off" defaultValue={etat.saisies.libelle ?? ''} />
      </div>
      <button type="submit" disabled={enCours}>
        Ajouter la journée
      </button>
    </form>
  );
}

function Ligne({ journee }: { journee: Journee }) {
  const [etatModif, modifier, modifEnCours] = useActionState(modifierJourneeAction, INITIAL);
  const [etatSuppr, supprimer, supprEnCours] = useActionState(supprimerJourneeAction, INITIAL);
  const id = `journee-${journee.id}`;
  return (
    <tr>
      <th scope="row">{formaterJour(journee.jour)}</th>
      <td>
        <form action={modifier} className="saisie" key={`${etatModif.statut}-${journee.jour}-${journee.libelle}`}>
          <input type="hidden" name="id" value={journee.id} />
          <label htmlFor={`${id}-jour`}>Date</label>
          <input id={`${id}-jour`} name="jour" type="date" required defaultValue={etatModif.saisies.jour ?? journee.jour} />
          <label htmlFor={`${id}-libelle`}>Libellé</label>
          <input id={`${id}-libelle`} name="libelle" type="text" required autoComplete="off" defaultValue={etatModif.saisies.libelle ?? journee.libelle} />
          <button type="submit" disabled={modifEnCours}>
            Modifier
          </button>
        </form>
        <Message etat={etatModif} />
      </td>
      <td>
        <form action={supprimer}>
          <input type="hidden" name="id" value={journee.id} />
          <button type="submit" disabled={supprEnCours} aria-label={`Supprimer la journée spéciale du ${formaterJour(journee.jour)}`}>
            Supprimer
          </button>
        </form>
        <Message etat={etatSuppr} />
      </td>
    </tr>
  );
}

/** Section des journées spéciales de la page Réglages (lot 9.1b). Affichage et saisie seuls. */
export function Journees({ journees }: { journees: Journee[] }) {
  return (
    <>
      <Ajout />
      {journees.length === 0 ? (
        <p className="note">Aucune journée spéciale saisie.</p>
      ) : (
        <div className="defilement" role="region" aria-label="Journées spéciales saisies" tabIndex={0}>
          <table>
            <caption className="note">Journées spéciales saisies, la plus récente d’abord.</caption>
            <thead>
              <tr>
                <th scope="col">Jour</th>
                <th scope="col">Date et libellé</th>
                <th scope="col">Supprimer</th>
              </tr>
            </thead>
            <tbody>
              {journees.map((j) => (
                <Ligne key={j.id} journee={j} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
