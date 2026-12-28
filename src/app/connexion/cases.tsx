'use client';

import { useRef, type KeyboardEvent } from 'react';

import { LONGUEUR_CODE, repartirChiffres } from '@/lib/acces/code';

type Props = { cases: readonly string[]; changer: (cases: readonly string[]) => void; idErreur: string | null };

/** Une case par chiffre (maquette Connexion_code). Coller le code, ou le laisser remplir par le téléphone, remplit tout. */
export function CasesCode({ cases, changer, idErreur }: Props) {
  const champs = useRef<(HTMLInputElement | null)[]>([]);
  const aller = (i: number) => champs.current[i]?.focus();
  const placer = (depart: number, saisie: string) => {
    const r = repartirChiffres(cases, depart, saisie);
    changer(r.cases);
    aller(r.suivante);
  };
  const vider = (i: number) => changer(cases.map((c, j) => (j === i ? '' : c)));

  const saisir = (i: number, valeur: string) => {
    if (valeur === '') return vider(i);
    // Case déjà remplie : le chiffre tapé remplace l'ancien.
    placer(i, valeur.length === 2 ? valeur.replace(cases[i]!, '') : valeur);
  };
  const touche = (e: KeyboardEvent, i: number) => {
    if (e.key === 'ArrowLeft' && i > 0) aller(i - 1);
    else if (e.key === 'ArrowRight' && i < LONGUEUR_CODE - 1) aller(i + 1);
    else if (e.key === 'Backspace' && cases[i] === '' && i > 0) {
      vider(i - 1);
      aller(i - 1);
    } else return;
    e.preventDefault();
  };

  return (
    <div role="group" aria-label={`Code à ${LONGUEUR_CODE} chiffres`} aria-describedby={idErreur ?? undefined} className="cases-code">
      {cases.map((c, i) => (
        <input
          key={i}
          ref={(e) => {
            champs.current[i] = e;
          }}
          name="code"
          aria-label={`Chiffre ${i + 1} sur ${LONGUEUR_CODE}`}
          aria-invalid={idErreur === null ? undefined : true}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          autoFocus={i === 0}
          required
          value={c}
          onChange={(e) => saisir(i, e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            placer(i, e.clipboardData.getData('text'));
          }}
          onKeyDown={(e) => touche(e, i)}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
