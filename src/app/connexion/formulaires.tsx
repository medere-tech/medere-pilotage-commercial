'use client';

import { useActionState, useState } from 'react';

import { Icone } from '@/app/_composants/icones';
import { CASES_VIDES, DUREE_VALIDITE, LONGUEUR_CODE } from '@/lib/acces/code';

import { connexionAction, type EtatConnexion } from './actions';
import { CasesCode } from './cases';

const DEPART: EtatConnexion = { etape: 'adresse', email: '', message: null };
const ID_ERREUR = 'erreur-connexion';

function Erreur({ children }: { children: string }) {
  return (
    <p id={ID_ERREUR} role="alert" className="message-erreur">
      <Icone nom="attention" taille={18} trait={2.2} />
      <span>{children}</span>
    </p>
  );
}

type Props = { etat: EtatConnexion; avis: string | null; agir: (formulaire: FormData) => void; enCours: boolean };

/** Une étape à la fois, comme la maquette. L'adresse affichée est celle qui vient d'être saisie. */
export function EcranConnexion({ etat, avis, agir, enCours }: Props) {
  const { etape, email, message } = etat;
  const [code, setCode] = useState(CASES_VIDES);
  const oublierCode = () => setCode(CASES_VIDES);
  const erreur = message?.ton === 'erreur' ? message.texte : null;
  const signale = erreur === null ? {} : { 'aria-invalid': true, 'aria-describedby': ID_ERREUR };

  if (etape === 'adresse') {
    // L'avis (lien expiré, accès refusé) vaut à l'ouverture de la page, pas après une réponse.
    const texte = erreur ?? (email === '' ? avis : null);
    return (
      <form key="adresse" action={agir} className="etape-connexion">
        <div>
          <h1>Se connecter</h1>
          <p>Nous vous envoyons un lien et un code à {LONGUEUR_CODE} chiffres par email.</p>
        </div>
        <div className="champ-connexion">
          <label htmlFor="email">Adresse email professionnelle</label>
          <input id="email" name="email" type="email" autoComplete="email" defaultValue={email} required {...signale} />
          {texte !== null && <Erreur>{texte}</Erreur>}
        </div>
        <button type="submit" name="intention" value="demander" className="bouton bouton-fort" disabled={enCours}>
          Recevoir mon lien
        </button>
      </form>
    );
  }
  return (
    <form key="code" action={agir} className="etape-connexion">
      <input type="hidden" name="email" value={email} />
      <div>
        <h1>Consultez vos emails</h1>
        <p>
          Si cette adresse est autorisée, un lien et un code viennent d’être envoyés à <b>{email}</b>. Cliquez sur le lien, ou saisissez le code. Ils sont valables {DUREE_VALIDITE}.
        </p>
      </div>
      <div className="champ-connexion">
        <CasesCode cases={code} changer={setCode} idErreur={erreur === null ? null : ID_ERREUR} />
        {erreur !== null && <Erreur>{erreur}</Erreur>}
        {message?.ton === 'info' && (
          <p role="status" className="message-ok">
            {message.texte}
          </p>
        )}
      </div>
      <button type="submit" name="intention" value="verifier" className="bouton bouton-fort" disabled={enCours}>
        Se connecter
      </button>
      <div className="autres-choix">
        <button type="submit" name="intention" value="changer" formNoValidate onClick={oublierCode} disabled={enCours}>
          Changer d’adresse
        </button>
        <button type="submit" name="intention" value="renvoyer" formNoValidate onClick={oublierCode} disabled={enCours}>
          Renvoyer un code
        </button>
      </div>
    </form>
  );
}

export function Connexion({ avis }: { avis: string | null }) {
  const [etat, agir, enCours] = useActionState(connexionAction, DEPART);
  return <EcranConnexion etat={etat} avis={avis} agir={agir} enCours={enCours} />;
}
