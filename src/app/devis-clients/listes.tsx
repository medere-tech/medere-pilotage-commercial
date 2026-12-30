import { NomPersonne } from '@/app/_composants/nom';
import type { ClientAReinscrire, DevisEnAttente } from '@/lib/alertes/lecteur-pilotage';
import { lienDevis } from '@/lib/alertes/message';
import { lienClient } from '@/lib/airtable/liens';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';

/* Listes repliées de l'écran Devis, lues à leur ouverture (src/app/_replis/actions.tsx). */

export const BLOCS: Record<string, string> = { equipe: 'Équipe', freelances: 'Freelances', non_attribue: 'Non attribué', non_rattache: 'Non rattaché', total: 'Total' };

/** À qui est un devis ou un client ; sans personne, le bloc où il est compté. */
const aQui = (d: { bloc: string; commercialRecordId: string | null; nom: string | null }) => (d.nom === null ? (BLOCS[d.bloc] ?? d.bloc) : <NomPersonne id={d.commercialRecordId} nom={d.nom} />);

export const ListeDevis = ({ devis }: { devis: DevisEnAttente[] }) => (
  <ul>
    {devis.map((d) => (
      <li key={d.devisRecordId}>
        {aQui(d)} : {formaterEuros(d.montant)}, {accorder(d.ancienneteJours, 'jour', 'jours')},{' '}
        <a href={lienDevis(d.devisRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
          ouvrir dans Airtable
        </a>
      </li>
    ))}
  </ul>
);

export const ListeArchives = ({ devis }: { devis: DevisEnAttente[] }) => (
  <ul>
    {devis.map((d) => (
      <li key={d.devisRecordId}>
        {aQui(d)} : {formaterEuros(d.montant)}, créé le {formaterJour(d.creeLe)}, il y a {accorder(d.ancienneteJours, 'jour', 'jours')},{' '}
        <a href={lienDevis(d.devisRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
          ouvrir dans Airtable
        </a>
      </li>
    ))}
  </ul>
);

export const ListeClients = ({ clients, annee }: { clients: ClientAReinscrire[]; annee: number }) => (
  <div className="defilement" role="region" aria-label="Liste des clients à réinscrire" tabIndex={0}>
    <table>
      <thead>
        <tr>
          <th scope="col">Commercial</th>
          <th scope="col">Fiche</th>
          <th scope="col" className="nombre">Inscriptions {annee}</th>
        </tr>
      </thead>
      <tbody>
        {clients.map((c) => (
          <tr key={c.clientRecordId}>
            <td>{aQui(c)}</td>
            <td>
              <a href={lienClient(c.clientRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
                Ouvrir dans Airtable
              </a>
            </td>
            <td className="nombre">{formaterEuros(c.montantReference)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
