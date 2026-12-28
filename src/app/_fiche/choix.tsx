'use client';

import { PERIODES, type ClePeriode } from '@/lib/kpi/periode';

type Option = { id: string; nom: string };
type Props = { equipe: Option[]; freelances: Option[]; commercial: string | null; cle: ClePeriode; du: string; au: string };

const envoyer = (e: { currentTarget: HTMLSelectElement }) => e.currentTarget.form?.requestSubmit();

/**
 * Choix de la période, et du commercial sur téléphone (les boutons de la page le font sur ordinateur).
 * Formulaire GET : le choix est dans l'adresse. Sans JavaScript, un bouton l'envoie.
 */
export function ChoixFiche({ equipe, freelances, commercial, cle, du, au }: Props) {
  const options = (l: Option[]) =>
    l.map((p) => (
      <option key={p.id} value={p.id}>
        {p.nom}
      </option>
    ));
  return (
    <form action="/commerciaux" method="get" className="choix-fiche" key={`${commercial}-${cle}`}>
      <p className="lecture" id="aide-choix">
        La page se recharge dès qu’un choix est fait.
      </p>
      {du !== '' && au !== '' && (
        <>
          <input type="hidden" name="du" value={du} />
          <input type="hidden" name="au" value={au} />
        </>
      )}
      <div className="hors-ordinateur">
        <label htmlFor="commercial">Commercial</label>
        <select id="commercial" name="commercial" defaultValue={commercial ?? undefined} onChange={envoyer} aria-describedby="aide-choix">
          {options(equipe)}
          {freelances.length > 0 && <optgroup label="Freelances">{options(freelances)}</optgroup>}
        </select>
      </div>
      <div>
        <label htmlFor="periode">Période</label>
        <select id="periode" name="periode" defaultValue={cle} onChange={envoyer} aria-describedby="aide-choix">
          {PERIODES.map((p) => (
            <option key={p.cle} value={p.cle}>
              {p.libelle}
            </option>
          ))}
        </select>
      </div>
      <noscript>
        <button type="submit" className="bouton">
          Afficher
        </button>
      </noscript>
    </form>
  );
}
