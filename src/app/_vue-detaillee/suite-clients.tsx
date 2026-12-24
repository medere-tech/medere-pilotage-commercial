'use client';

import { useState, useTransition } from 'react';

import { Icone } from '@/app/_composants/icones';
import { suiteClientsAction } from '@/app/kpi/actions';
import { formaterNombre } from '@/lib/format/affichage';
import type { ClientAffiche } from '@/lib/kpi/clients-affiches';
import { ajouterPage } from '@/lib/kpi/suite-clients';

const PAGE = 20;

/** Liste des clients à réinscrire. La suite s'ajoute sous les lignes déjà lues, sans recharger la page. */
export function ListeClients({ premieres, total: totalInitial, colonneMontant }: { premieres: ClientAffiche[]; total: number; colonneMontant: string }) {
  const [{ lignes, total }, setListe] = useState({ lignes: premieres, total: totalInitial });
  const [echec, setEchec] = useState(false);
  const [enCours, demarrer] = useTransition();
  const reste = Math.max(0, total - lignes.length);
  const suite = () => {
    if (enCours) return;
    demarrer(async () => {
      const r = await suiteClientsAction(lignes.length).catch(() => ({ ok: false }) as const);
      setEchec(!r.ok);
      if (!r.ok) return;
      setListe((avant) => ajouterPage(avant, r));
    });
  };
  // aria-disabled et non disabled : le bouton garde la place du clavier pendant la lecture.
  return (
    <>
      <div className="defilement" role="region" aria-labelledby="t-reinscrire" tabIndex={0}>
        <table className="tableau-liste">
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col">Spécialité</th>
              <th scope="col">{colonneMontant}</th>
              <th scope="col">Dernier appel</th>
              <th scope="col">Fiche client</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.lien}>
                <th scope="row">{l.commercial}</th>
                <td>{l.specialite}</td>
                <td>{l.montant}</td>
                <td>{l.dernierAppel}</td>
                <td>
                  <a href={l.lien} target="_blank" rel="noreferrer" className="lien-fiche">
                    Ouvrir<span className="lecture"> la fiche du client de {l.montant} dans Airtable, nouvel onglet</span>
                    <Icone nom="sortie" taille={14} />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="notes suite-liste">
        <p role="status">
          {formaterNombre(lignes.length)} {lignes.length > 1 ? 'clients affichés' : 'client affiché'} sur {formaterNombre(total)}
        </p>
        {echec && <p role="alert">La suite n’a pas pu être lue. Réessayez dans un instant.</p>}
        {reste > 0 && (
          <button type="button" className="bouton" onClick={suite} aria-disabled={enCours}>
            {enCours ? 'Lecture en cours' : reste === 1 ? 'Voir le dernier' : `Voir les ${Math.min(PAGE, reste)} suivants`}
          </button>
        )}
      </div>
    </>
  );
}
