'use client';

import { useActionState } from 'react';

import { demanderConnexionAction, verifierCodeAction, type EtatConnexion } from './actions';

const INITIAL: EtatConnexion = { message: null, erreur: false };

/** Deux étapes : recevoir un lien et un code par email, puis saisir le code (ou suivre le lien). */
export function FormulairesConnexion() {
  const [envoi, demander, envoiEnCours] = useActionState(demanderConnexionAction, INITIAL);
  const [code, verifier, codeEnCours] = useActionState(verifierCodeAction, INITIAL);
  return (
    <>
      <form action={demander} className="formulaire">
        <h2>1. Recevoir un lien et un code</h2>
        <label htmlFor="email-envoi">Adresse email professionnelle</label>
        <input id="email-envoi" name="email" type="email" autoComplete="email" required />
        <button type="submit" disabled={envoiEnCours}>
          Recevoir un lien de connexion
        </button>
        {envoi.message ? (
          <p role="status" className={envoi.erreur ? 'message-erreur' : 'message-ok'}>
            {envoi.message}
          </p>
        ) : null}
      </form>
      <form action={verifier} className="formulaire">
        <h2>2. Ou saisir le code reçu</h2>
        <label htmlFor="email-code">Adresse email professionnelle</label>
        <input id="email-code" name="email" type="email" autoComplete="email" required />
        <label htmlFor="code">Code reçu par email</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required />
        <button type="submit" disabled={codeEnCours}>
          Se connecter
        </button>
        {code.message ? (
          <p role="alert" className="message-erreur">
            {code.message}
          </p>
        ) : null}
      </form>
    </>
  );
}
