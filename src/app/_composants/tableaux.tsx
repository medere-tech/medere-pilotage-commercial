import type { LigneCa } from '@/lib/ca/lecteur';
import { formaterEuros } from '@/lib/format/affichage';

const PERIMETRES: Record<string, string> = {
  equipe: 'Équipe',
  equipe_ca_seulement: 'CA seulement',
  freelance: 'Freelance',
};

/**
 * Tableau d'un bloc nominatif (Équipe ou Freelances) : une ligne par personne,
 * puis la ligne de total rendue par la base. Rien n'est additionné ici.
 */
export function TableauBloc(props: {
  id: string;
  titre: string;
  lignes: LigneCa[];
  bloc: 'equipe' | 'freelances';
  libelleCa: string;
  libelleTotal: string;
  avecWeekEnd?: boolean;
}) {
  const { id, titre, lignes, bloc, libelleCa, libelleTotal, avecWeekEnd = false } = props;
  const personnes = lignes.filter((l) => l.bloc === bloc && l.ligne === 'commercial');
  const total = lignes.find((l) => l.bloc === bloc && l.ligne === 'total');
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{titre}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            {bloc === 'equipe' && <th scope="col">Périmètre</th>}
            <th scope="col" className="nombre">
              {libelleCa}
            </th>
            {avecWeekEnd && (
              <th scope="col" className="nombre">
                dont week-end
              </th>
            )}
            <th scope="col" className="nombre">
              Transactions
            </th>
          </tr>
        </thead>
        <tbody>
          {personnes.length === 0 && (
            <tr>
              <td colSpan={avecWeekEnd ? 5 : 4}>Aucune personne dans ce bloc.</td>
            </tr>
          )}
          {personnes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">{l.nom}</th>
              {bloc === 'equipe' && <td>{PERIMETRES[l.perimetre ?? ''] ?? l.perimetre}</td>}
              <td className="nombre">{formaterEuros(l.ca)}</td>
              {avecWeekEnd && <td className="nombre">{formaterEuros(l.caWeekEnd)}</td>}
              <td className="nombre">{l.nbTransactions}</td>
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row" colSpan={bloc === 'equipe' ? 2 : 1}>
                {libelleTotal}
              </th>
              <td className="nombre">{formaterEuros(total.ca)}</td>
              {avecWeekEnd && <td className="nombre">{formaterEuros(total.caWeekEnd)}</td>}
              <td className="nombre">{total.nbTransactions}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** CA hors équipe et hors freelances, puis le total de toutes les transactions de la période (à rapprocher d'Airtable). */
export function TableauHorsEquipe(props: { id: string; lignes: LigneCa[]; libelleCa: string; avecEnAttente: boolean; avecWeekEnd?: boolean }) {
  const { id, lignes, libelleCa, avecEnAttente, avecWeekEnd = false } = props;
  const ligne = (bloc: LigneCa['bloc']) => lignes.find((l) => l.bloc === bloc && l.ligne === 'total');
  const rangees: { bloc: LigneCa['bloc']; libelle: string; detail: string }[] = [
    { bloc: 'non_attribue', libelle: 'Non attribué', detail: 'Direct DPC, nom inconnu, ancien commercial, hors dashboard, périmètre manquant' },
    ...(avecEnAttente
      ? [{ bloc: 'en_attente' as const, libelle: 'En attente d’attribution', detail: 'commercial pas encore renseigné aujourd’hui ; rattaché la nuit suivante' }]
      : []),
  ];
  const total = ligne('total');
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>Non attribué et en attente</caption>
        <thead>
          <tr>
            <th scope="col">Bloc</th>
            <th scope="col" className="nombre">
              {libelleCa}
            </th>
            {avecWeekEnd && (
              <th scope="col" className="nombre">
                dont week-end
              </th>
            )}
            <th scope="col" className="nombre">
              Transactions
            </th>
          </tr>
        </thead>
        <tbody>
          {rangees.map(({ bloc, libelle, detail }) => {
            const l = ligne(bloc);
            return (
              <tr key={bloc}>
                <th scope="row">
                  {libelle}
                  <br />
                  <span className="note">{detail}</span>
                </th>
                <td className="nombre">{l ? formaterEuros(l.ca) : 'indisponible'}</td>
                {avecWeekEnd && <td className="nombre">{l ? formaterEuros(l.caWeekEnd) : 'indisponible'}</td>}
                <td className="nombre">{l?.nbTransactions ?? 'indisponible'}</td>
              </tr>
            );
          })}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row">Toutes les ventes de la période (total d’Airtable)</th>
              <td className="nombre">{formaterEuros(total.ca)}</td>
              {avecWeekEnd && <td className="nombre">{formaterEuros(total.caWeekEnd)}</td>}
              <td className="nombre">{total.nbTransactions}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
