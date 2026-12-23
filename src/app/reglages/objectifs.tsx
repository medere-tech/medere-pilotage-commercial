'use client';

import { useActionState } from 'react';

import { formaterEuros } from '@/lib/format/affichage';
import type { TotalObjectifs } from '@/lib/objectifs/depot-objectifs';
import type { EtatObjectifs } from '@/lib/objectifs/enregistrer';
import type { Objectif } from '@/lib/objectifs/validation';

import { enregistrerObjectifsAction, supprimerObjectifAction } from './actions-objectifs';
import { Message } from './message';

const INITIAL: EtatObjectifs = { statut: 'initial', message: null, erreurs: {}, saisies: {} };

/** « 8000.00 » → « 8000 », « 8500.50 » → « 8500,50 » : valeur du champ, sans espace à retaper. */
const saisie = (montant: string | null) => (montant ?? '').replace(/\.00$/, '').replace('.', ',');

/** Objectifs d'un mois (lot 9.2b, C35) : un champ par personne, un seul bouton pour enregistrer. */
export function Objectifs({ mois, nomMois, objectifs, total }: { mois: string; nomMois: string; objectifs: Objectif[]; total: TotalObjectifs }) {
  const [etat, enregistrer, enCours] = useActionState(enregistrerObjectifsAction, INITIAL);
  const [etatSuppr, supprimer, supprEnCours] = useActionState(supprimerObjectifAction, INITIAL);
  if (objectifs.length === 0) return <p className="note">Personne dans l’équipe pour l’instant : la liste vient d’Airtable.</p>;
  return (
    <>
      <form action={enregistrer} className="formulaire" key={`${mois}-${etat.statut}-${JSON.stringify(etat.saisies)}-${JSON.stringify(objectifs)}`}>
        <Message etat={etat} />
        <Message etat={etatSuppr} />
        <input type="hidden" name="mois" value={mois} />
        <ul className="objectifs">
          {objectifs.map((o) => {
            const nom = `montant:${o.commercialRecordId}`;
            const id = `objectif-${o.commercialRecordId}`;
            return (
              <li key={o.commercialRecordId}>
                <label htmlFor={id}>{o.nom ?? 'Sans nom'}</label>
                <span className="saisie">
                  <input id={id} name={nom} type="text" inputMode="decimal" autoComplete="off" defaultValue={etat.saisies[nom] ?? saisie(o.montant)} aria-invalid={etat.erreurs[nom] ? true : undefined} aria-describedby={o.montant === null ? `${id}-vide` : undefined} />
                  <span aria-hidden="true">€</span>
                </span>
                {o.montant === null ? (
                  <span className="note" id={`${id}-vide`}>
                    pas encore saisi
                  </span>
                ) : (
                  // Bouton d'un autre formulaire : la touche Entrée dans un champ ne peut pas supprimer.
                  <button type="submit" form={`supprimer-${id}`} disabled={supprEnCours} aria-label={`Supprimer l’objectif de ${o.nom ?? 'sans nom'} pour ${nomMois}`}>
                    Supprimer
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="total-objectifs">
          {total.objectif === null ? `Total de l’équipe : pas encore disponible, ${total.nbSaisis} sur ${total.nbPersonnes} saisis.` : `Total de l’équipe : ${formaterEuros(total.objectif)}.`}
        </p>
        <button type="submit" disabled={enCours}>
          Enregistrer les objectifs de {nomMois}
        </button>
      </form>
      {objectifs
        .filter((o) => o.montant !== null)
        .map((o) => (
          <form key={o.commercialRecordId} id={`supprimer-objectif-${o.commercialRecordId}`} action={supprimer} hidden>
            <input type="hidden" name="mois" value={mois} />
            <input type="hidden" name="commercial" value={o.commercialRecordId} />
          </form>
        ))}
    </>
  );
}
