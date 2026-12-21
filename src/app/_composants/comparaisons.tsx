import type { Comparaison, LigneComparaison, MoyenneActivite } from '@/lib/ca/lecteur';
import { formaterDate, formaterDecimale, formaterDuree, formaterEcartEuros, formaterEcartPct, formaterEuros, formaterJourCourt, formaterJourLong } from '@/lib/format/affichage';

/*
 * Comparaisons à périmètre égal (règle C15) et moyennes d'activité (lot 4). Aucun
 * calcul : k, référence, écarts, pourcentages et moyennes viennent des fonctions
 * SQL comparaison_ca et moyennes_activite_semaine ; ce fichier ne fait que les
 * mettre en forme.
 */

const tiret = '—';

const LIBELLES: Record<Comparaison['reference'], { titre: string; n1: boolean }> = {
  semaine_precedente: { titre: 'Face à la semaine précédente', n1: false },
  semaine_n1: { titre: 'Face à la même semaine ISO de l’année précédente (N-1)', n1: true },
  mois_precedent: { titre: 'Face au mois précédent (M-1)', n1: false },
  mois_n1: { titre: 'Face au même mois de l’année précédente (N-1)', n1: true },
};

/** Phrase qui dit exactement ce qui est comparé, ou pourquoi rien ne l'est. */
function Explication({ c }: { c: Comparaison }) {
  const n1 = LIBELLES[c.reference].n1;
  if (c.motif === 'aucun_jour_ecoule') {
    return <p className="note">Aucun jour ouvré terminé dans la période : pas encore de comparaison (la journée en cours n’est pas comptée).</p>;
  }
  if (c.motif === 'semaine_absente_n1') {
    return <p className="alerte">N-1 non disponible : cette semaine ISO n’existe pas l’année précédente (semaine 53).</p>;
  }
  if (c.motif === 'reference_non_couverte') {
    return (
      <p className="alerte">
        {n1 ? 'N-1 non disponible' : 'Référence non disponible'} :{' '}
        {c.couverture ? `Transactions incomplète avant le ${formaterDate(c.couverture)}` : 'début de couverture des données inconnu'}, et la période de
        référence commence {c.refDebut ? `le ${formaterJourLong(c.refDebut)}` : 'avant'}. Jamais de comparaison sur une référence incomplète.
      </p>
    );
  }
  return (
    <p className="note">
      {c.k} jour{c.k > 1 ? 's' : ''} ouvré{c.k > 1 ? 's' : ''} terminé{c.k > 1 ? 's' : ''} (du {formaterJourCourt(c.debut)} au{' '}
      {c.dernierJour ? formaterJourCourt(c.dernierJour) : tiret}) face aux {c.kReference} premier{c.kReference > 1 ? 's' : ''} jour
      {c.kReference > 1 ? 's' : ''} ouvré{c.kReference > 1 ? 's' : ''} de la référence (du {c.refDebut ? formaterJourCourt(c.refDebut) : tiret} au{' '}
      {c.refDernierJour ? formaterJourCourt(c.refDernierJour) : tiret}). Week-end, fériés et journée en cours exclus des deux côtés.
      {c.kReference < c.k && (
        <strong> La référence n’a que {c.kReference} jours ouvrés : elle est comparée en entier.</strong>
      )}
    </p>
  );
}

function Cellules({ l }: { l: LigneComparaison }) {
  return (
    <>
      <td className="nombre">{formaterEuros(l.ca)}</td>
      <td className="nombre">{l.caReference === null ? tiret : formaterEuros(l.caReference)}</td>
      <td className="nombre">{l.ecart === null ? tiret : formaterEcartEuros(l.ecart)}</td>
      <td className="nombre">{l.ecartPct === null ? tiret : formaterEcartPct(l.ecartPct)}</td>
    </>
  );
}

/** Une comparaison : équipe (personnes puis total), freelances, non attribué. */
export function TableauComparaison({ id, comparaison }: { id: string; comparaison: Comparaison }) {
  const c = comparaison;
  const groupes: { bloc: LigneComparaison['bloc']; total: string }[] = [
    { bloc: 'equipe', total: 'Total équipe' },
    { bloc: 'freelances', total: 'Total freelances (hors équipe)' },
  ];
  const nonAttribue = c.lignes.find((l) => l.bloc === 'non_attribue' && l.ligne === 'total');
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{LIBELLES[c.reference].titre}</h3>
      <Explication c={c} />
      {c.k > 0 && (
        <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Commercial</th>
                <th scope="col" className="nombre">CA à périmètre égal</th>
                <th scope="col" className="nombre">Référence</th>
                <th scope="col" className="nombre">Écart</th>
                <th scope="col" className="nombre">Écart en %</th>
              </tr>
            </thead>
            {groupes.map((g) => (
              <tbody key={g.bloc}>
                {c.lignes
                  .filter((l) => l.bloc === g.bloc && l.ligne === 'commercial')
                  .map((l) => (
                    <tr key={l.commercialRecordId}>
                      <th scope="row">{l.nom}</th>
                      <Cellules l={l} />
                    </tr>
                  ))}
                {c.lignes
                  .filter((l) => l.bloc === g.bloc && l.ligne === 'total')
                  .map((l) => (
                    <tr key={`total-${g.bloc}`} className="ligne-total">
                      <th scope="row">{g.total}</th>
                      <Cellules l={l} />
                    </tr>
                  ))}
              </tbody>
            ))}
            {nonAttribue && (
              <tfoot>
                <tr>
                  <th scope="row">Non attribué (hors équipe)</th>
                  <Cellules l={nonAttribue} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {c.disponible && <p className="note">Écart en % seulement quand la référence est strictement positive.</p>}
    </section>
  );
}

/** Moyennes d'activité de la semaine, par commercial (Équipe hors « CA seulement », puis Freelances). */
export function TableauMoyennes(props: { id: string; titre: string; lignes: MoyenneActivite[]; bloc: 'equipe' | 'freelances' }) {
  const { id, titre, lignes, bloc } = props;
  const personnes = lignes.filter((l) => l.bloc === bloc);
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{titre}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">Appels par jour</th>
            <th scope="col" className="nombre">Temps au téléphone par jour</th>
            <th scope="col" className="nombre">Heure moyenne du premier appel</th>
            <th scope="col" className="nombre">Week-end et fériés : appels</th>
            <th scope="col" className="nombre">Week-end et fériés : durée</th>
          </tr>
        </thead>
        <tbody>
          {personnes.length === 0 && (
            <tr>
              <td colSpan={6}>Aucune personne dans ce bloc.</td>
            </tr>
          )}
          {personnes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">
                {l.nom}
                {l.joursAbsence > 0 && (
                  <small className="note">
                    {' '}
                    (absent {l.joursAbsence} jour{l.joursAbsence > 1 ? 's' : ''}, exclu{l.joursAbsence > 1 ? 's' : ''} des moyennes)
                  </small>
                )}
              </th>
              <td className="nombre">{l.appelsParJour === null ? tiret : formaterDecimale(l.appelsParJour)}</td>
              <td className="nombre">{l.dureeParJourSecondes === null ? tiret : formaterDuree(l.dureeParJourSecondes)}</td>
              <td className="nombre">
                {l.heureMoyennePremierAppel ?? tiret}
                <small className="note"> ({l.joursAvecAppel} jour{l.joursAvecAppel > 1 ? 's' : ''})</small>
              </td>
              <td className="nombre">{l.appelsHorsJoursOuvres}</td>
              <td className="nombre">{formaterDuree(l.dureeHorsJoursOuvresSecondes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Pas de projection (n = 0) : la date vient de la base (projection_disponible_le),
 * juste pour une semaine ou un mois à venir comme pour un lundi férié.
 */
export function SansProjection({ disponibleLe }: { disponibleLe: string | null }) {
  return disponibleLe === null ? <>Aucun jour ouvré dans la période : pas de projection</> : <>Projection disponible à partir du {formaterJourLong(disponibleLe)}</>;
}

/** Réserves sur les données d'appels, tant que Q2 et la clé Aircall (Q12) sont ouvertes. */
export function ReservesAppels({ aircallNonConfiguree }: { aircallNonConfiguree: boolean }) {
  return (
    <>
      {aircallNonConfiguree && (
        <p className="alerte" role="note">
          Aircall non configurée (clé API absente, Q12) : les appels Aircall récents manquent, les moyennes sont donc incomplètes.
        </p>
      )}
      <p className="alerte" role="note">
        Durée Flunter non confirmée (Q2) : la durée d’un appel Flunter est prise telle que Flunter la donne ; on ne sait pas encore si elle inclut la
        sonnerie.
      </p>
    </>
  );
}
