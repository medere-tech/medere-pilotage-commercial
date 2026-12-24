'use client';

import { useActionState } from 'react';

import type { EtatFormulaire } from '@/lib/reglages/enregistrer';
import { champDuReglage, valeurFormulaire, type Reglage } from '@/lib/reglages/validation';

import { enregistrerReglagesAction } from './actions';

const INITIAL: EtatFormulaire = { statut: 'initial', message: null, erreurs: {}, saisies: {} };

/** Ce que le libellé seul ne dit pas : un réglage partagé, ou qui ne va pas sans un autre. */
const AIDES: Record<string, string> = {
  seuil_ecart_net_pct:
    'Ce seuil sert à deux endroits : « À surveiller » dans Semaine en cours, et « Où ça décroche » dans Vue détaillée, avec sa phrase du haut. Le changer change les deux.',
  min_contacts_ecart_net: 'En dessous, le chiffre s’affiche sans repère. L’écart lui-même se règle avec le seuil « À surveiller », juste au-dessus.',
  min_devis_ecart_net: 'En dessous, le chiffre s’affiche sans repère. Vaut pour la signature, son délai et les devis en attente.',
};

/**
 * Formulaire des réglages : un champ par réglage, du type de son unité. Affichage seul :
 * la validation qui fait foi est côté serveur (src/lib/reglages/validation.ts) puis en base.
 */
export function FormulaireReglages({ reglages }: { reglages: Reglage[] }) {
  const [etat, enregistrer, enCours] = useActionState(enregistrerReglagesAction, INITIAL);
  return (
    // La clé recrée le formulaire après chaque envoi : il reprend les saisies refusées, ou les valeurs enregistrées.
    <form action={enregistrer} className="formulaire formulaire-reglages" key={`${etat.statut}-${JSON.stringify(etat.saisies)}-${reglages.map((r) => r.valeur).join()}`}>
      {etat.message ? (
        <div className={etat.statut === 'refuse' ? 'alerte' : 'message-ok'} role={etat.statut === 'refuse' ? 'alert' : 'status'}>
          <p>{etat.message}</p>
        </div>
      ) : null}
      {reglages.map((r) => {
        const champ = champDuReglage(r);
        const id = `reglage-${r.cle}`;
        const erreur = etat.erreurs[r.cle];
        const aide = AIDES[r.cle];
        return (
          <div className="champ" key={r.cle}>
            <label htmlFor={id}>{r.libelle}</label>
            {champ ? (
              <span className="saisie">
                <input
                  id={id}
                  name={`reglage:${r.cle}`}
                  type={champ.type}
                  defaultValue={etat.saisies[r.cle] ?? valeurFormulaire(r)}
                  required
                  aria-invalid={erreur ? true : undefined}
                  aria-describedby={[aide && `${id}-aide`, erreur && `${id}-erreur`].filter(Boolean).join(' ') || undefined}
                  {...(champ.type === 'number' ? { min: champ.min, max: champ.max, step: champ.step } : {})}
                />
                {champ.type === 'number' ? <span>{champ.suffixe}</span> : null}
              </span>
            ) : (
              <span className="note">
                {valeurFormulaire(r)} : non modifiable ici
              </span>
            )}
            {aide ? (
              <p className="note" id={`${id}-aide`}>
                {aide}
              </p>
            ) : null}
            {erreur ? (
              <p className="message-erreur" id={`${id}-erreur`}>
                {erreur}
              </p>
            ) : null}
          </div>
        );
      })}
      <button type="submit" disabled={enCours}>
        Enregistrer
      </button>
    </form>
  );
}
