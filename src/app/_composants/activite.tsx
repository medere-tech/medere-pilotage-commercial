import type { LigneActivite, LigneDevisJour } from '@/lib/ca/lecteur';
import { formaterDuree, formaterEuros } from '@/lib/format/affichage';

/*
 * Activité téléphonique et devis du jour (lot 3). Aucun calcul : chaque valeur, y
 * compris les totaux, vient des fonctions SQL activite_jour et devis_jour ; ce
 * fichier ne fait que les mettre en forme. Ce que chaque colonne inclut et exclut
 * est écrit dans la migration du lot 3 et dans docs/donnees.md.
 */

/** Case sans valeur. */
const tiret = '-';

/** Activité d'un bloc (Équipe ou Freelances) : une ligne par personne, puis la ligne de total rendue par la base. */
export function TableauActivite(props: { id: string; titre: string; lignes: LigneActivite[]; bloc: 'equipe' | 'freelances'; libelleTotal: string }) {
  const { id, titre, lignes, bloc, libelleTotal } = props;
  const personnes = lignes.filter((l) => l.bloc === bloc && l.ligne === 'commercial');
  const total = lignes.find((l) => l.bloc === bloc && l.ligne === 'total');
  const cellules = (l: LigneActivite) => (
    <>
      <td className="nombre">{l.heurePremierAppel ?? tiret}</td>
      <td className="nombre">{l.heureDernierAppel ?? tiret}</td>
      <td className="nombre">{l.nbAppels}</td>
      <td className="nombre">{formaterDuree(l.dureeTotaleSecondes)}</td>
      <td className="nombre">{l.nbDecroches}</td>
      <td className="nombre">{l.tauxDecrochePct === null ? tiret : `${l.tauxDecrochePct.replace('.', ',')} %`}</td>
      <td className="nombre">{l.contactsUniques}</td>
      <td className="nombre">{l.plusLongTrouSecondes === null ? tiret : formaterDuree(l.plusLongTrouSecondes)}</td>
    </>
  );
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{titre}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">Premier appel</th>
            <th scope="col" className="nombre">Dernier appel</th>
            <th scope="col" className="nombre">Appels passés</th>
            <th scope="col" className="nombre">Durée au téléphone</th>
            <th scope="col" className="nombre">Décrochés</th>
            <th scope="col" className="nombre">Taux de décroché</th>
            <th scope="col" className="nombre">Contacts joints</th>
            <th scope="col" className="nombre">Plus long trou</th>
          </tr>
        </thead>
        <tbody>
          {personnes.length === 0 && (
            <tr>
              <td colSpan={9}>Aucune personne dans ce bloc.</td>
            </tr>
          )}
          {personnes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">{l.nom}</th>
              {cellules(l)}
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row">{libelleTotal}</th>
              {cellules(total)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Devis du jour, par les blocs du CA ; la ligne de total vient de la base. */
export function TableauDevis(props: { id: string; titre: string; lignes: LigneDevisJour[]; bloc: 'equipe' | 'freelances'; libelleTotal: string }) {
  const { id, titre, lignes, bloc, libelleTotal } = props;
  const personnes = lignes.filter((l) => l.bloc === bloc && l.ligne === 'commercial');
  const total = lignes.find((l) => l.bloc === bloc && l.ligne === 'total');
  const cellules = (l: LigneDevisJour) => (
    <>
      <td className="nombre">{l.devisEnvoyes}</td>
      <td className="nombre">{formaterEuros(l.montantEnvoyes)}</td>
      <td className="nombre">{l.devisSignes}</td>
      <td className="nombre">{formaterEuros(l.montantSignes)}</td>
    </>
  );
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{titre}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">Devis créés</th>
            <th scope="col" className="nombre">Montant créé</th>
            <th scope="col" className="nombre">Devis signés</th>
            <th scope="col" className="nombre">Montant signé</th>
          </tr>
        </thead>
        <tbody>
          {personnes.length === 0 && (
            <tr>
              <td colSpan={5}>Aucune personne dans ce bloc.</td>
            </tr>
          )}
          {personnes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">{l.nom}</th>
              {cellules(l)}
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row">{libelleTotal}</th>
              {cellules(total)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
