'use client';

import { useActionState } from 'react';

import type { Absence, CommercialAbsence } from '@/lib/absences/depot-absences';
import type { EtatAbsence } from '@/lib/absences/enregistrer';

import { ajouterAbsenceAction, modifierAbsenceAction, supprimerAbsenceAction } from './actions-absences';

const INITIAL: EtatAbsence = { statut: 'initial', message: null, erreurs: {}, saisies: {} };
const francaise = (jour: string) => jour.split('-').reverse().join('/');

function Message({ etat }: { etat: EtatAbsence }) {
  if (!etat.message) return null;
  return (
    <div className={etat.statut === 'refuse' ? 'alerte' : 'message-ok'} role={etat.statut === 'refuse' ? 'alert' : 'status'}>
      <p>{etat.message}</p>
      {Object.values(etat.erreurs).map((e) => (
        <p className="message-erreur" key={e}>
          {e}
        </p>
      ))}
    </div>
  );
}

/** Ajout d'une absence (C27) : commercial, du, au, dates incluses. Validation qui fait foi : serveur puis base. */
function Ajout({ commerciaux }: { commerciaux: CommercialAbsence[] }) {
  const [etat, ajouter, enCours] = useActionState(ajouterAbsenceAction, INITIAL);
  return (
    <form action={ajouter} className="formulaire formulaire-reglages" key={`${etat.statut}-${JSON.stringify(etat.saisies)}`}>
      <Message etat={etat} />
      <div className="champ">
        <label htmlFor="absence-commercial">Commercial</label>
        <select id="absence-commercial" name="commercial" required defaultValue={etat.saisies.commercial ?? ''}>
          <option value="" disabled>
            Choisir
          </option>
          {commerciaux.map((c) => (
            <option key={c.recordId} value={c.recordId}>
              {c.nom}
            </option>
          ))}
        </select>
      </div>
      <div className="champ">
        <label htmlFor="absence-du">Du (inclus)</label>
        <input id="absence-du" name="du" type="date" required defaultValue={etat.saisies.du ?? ''} />
      </div>
      <div className="champ">
        <label htmlFor="absence-au">Au (inclus)</label>
        <input id="absence-au" name="au" type="date" required defaultValue={etat.saisies.au ?? ''} />
      </div>
      <button type="submit" disabled={enCours}>
        Ajouter l’absence
      </button>
    </form>
  );
}

function Ligne({ absence }: { absence: Absence }) {
  const [etatModif, modifier, modifEnCours] = useActionState(modifierAbsenceAction, INITIAL);
  const [etatSuppr, supprimer, supprEnCours] = useActionState(supprimerAbsenceAction, INITIAL);
  const id = `absence-${absence.id}`;
  return (
    <tr>
      <th scope="row">{absence.nom ?? absence.commercialRecordId}</th>
      <td>
        <form action={modifier} className="saisie" key={`${etatModif.statut}-${absence.du}-${absence.au}`}>
          <input type="hidden" name="id" value={absence.id} />
          <label htmlFor={`${id}-du`}>Du</label>
          <input id={`${id}-du`} name="du" type="date" required defaultValue={etatModif.saisies.du ?? absence.du} />
          <label htmlFor={`${id}-au`}>au</label>
          <input id={`${id}-au`} name="au" type="date" required defaultValue={etatModif.saisies.au ?? absence.au} />
          <button type="submit" disabled={modifEnCours}>
            Modifier
          </button>
        </form>
        <Message etat={etatModif} />
      </td>
      <td>{francaise(absence.retour)}</td>
      <td>
        <form action={supprimer}>
          <input type="hidden" name="id" value={absence.id} />
          <button type="submit" disabled={supprEnCours} aria-label={`Supprimer l’absence du ${francaise(absence.du)} au ${francaise(absence.au)}`}>
            Supprimer
          </button>
        </form>
        <Message etat={etatSuppr} />
      </td>
    </tr>
  );
}

/** Section des absences de l'écran Réglages (lot 8 bis). Affichage et saisie seuls. */
export function Absences({ commerciaux, absences }: { commerciaux: CommercialAbsence[]; absences: Absence[] }) {
  return (
    <>
      <Ajout commerciaux={commerciaux} />
      {absences.length === 0 ? (
        <p className="note">Aucune absence saisie.</p>
      ) : (
        <div className="defilement">
          <table>
            <caption className="note">Absences saisies, les plus récentes d’abord. Retour : jour ouvré suivant la fin.</caption>
            <thead>
              <tr>
                <th scope="col">Commercial</th>
                <th scope="col">Dates (incluses)</th>
                <th scope="col">Retour</th>
                <th scope="col">Supprimer</th>
              </tr>
            </thead>
            <tbody>
              {absences.map((a) => (
                <Ligne key={a.id} absence={a} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
