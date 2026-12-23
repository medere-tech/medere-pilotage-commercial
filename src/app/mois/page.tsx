import { exigerAcces } from '@/lib/acces/garde';
import { SansProjection, TableauComparaison } from '@/app/_composants/comparaisons';
import { Courbe } from '@/app/_composants/courbe';
import { AnomaliesCommerciaux, EtatSources } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TableauHorsEquipe } from '@/app/_composants/tableaux';
import { jourDemande, type AnomalieCommercial, type Comparaison, type EtatSource, type LecteurTableauDeBord, type LigneMois } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

type Vue = Awaited<ReturnType<LecteurTableauDeBord['caMois']>>;

/** Case sans valeur. */
const tiret = '-';
const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** Une ligne par personne d'un bloc, puis le total rendu par la base : CA à date, ventes, panier, objectif. */
function TableauMois(props: { id: string; titre: string; lignes: LigneMois[]; bloc: 'equipe' | 'freelances'; libelleTotal: string; avecObjectif: boolean }) {
  const { id, titre, lignes, bloc, libelleTotal, avecObjectif } = props;
  const personnes = lignes.filter((l) => l.bloc === bloc && l.ligne === 'commercial');
  const total = lignes.find((l) => l.bloc === bloc && l.ligne === 'total');
  const cellules = (l: LigneMois) => (
    <>
      <td className="nombre">{formaterEuros(l.ca)}</td>
      <td className="nombre">{l.nbVentes}</td>
      <td className="nombre">{l.panierMoyen === null ? tiret : formaterEuros(l.panierMoyen)}</td>
    </>
  );
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{titre}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">CA du mois à date</th>
            <th scope="col" className="nombre">Ventes</th>
            <th scope="col" className="nombre">Panier moyen</th>
            {avecObjectif && <th scope="col">Objectif mensuel</th>}
          </tr>
        </thead>
        <tbody>
          {personnes.length === 0 && (
            <tr>
              <td colSpan={avecObjectif ? 5 : 4}>Aucune personne dans ce bloc.</td>
            </tr>
          )}
          {personnes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">{l.nom}</th>
              {cellules(l)}
              {avecObjectif && <td>{l.objectif === null ? 'objectif non renseigné' : formaterEuros(l.objectif)}</td>}
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row">{libelleTotal}</th>
              {cellules(total)}
              {avecObjectif && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/**
 * Vue mois (lot 4) : CA à date par commercial et équipe, projection de fin de mois
 * (C12), ventes et panier moyen (C13), comparaisons M-1 et N-1 à périmètre égal
 * (C15), CA de l'équipe par jour ouvré. Aucun calcul : tout vient des fonctions SQL.
 */
export default async function VueMois({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurSupabase();
  const demande = jourDemande((await searchParams).jour);

  let vue: Vue | null = null;
  let sources: EtatSource[] | null = null;
  let anomalies: AnomalieCommercial[] = [];
  try {
    [vue, sources, anomalies] = await Promise.all([lecteur.caMois(demande), lecteur.etatCollectes(), lecteur.anomalies()]);
  } catch (erreur) {
    console.error(`vue mois : ${(erreur as Error).message}`);
  }
  let comparaisons: Comparaison[] | null = null;
  try {
    comparaisons = await Promise.all([lecteur.comparaison('mois_precedent', demande), lecteur.comparaison('mois_n1', demande)]);
  } catch (erreur) {
    console.error(`vue mois, comparaisons : ${(erreur as Error).message}`);
  }

  const joursOuvres = vue?.jours.filter((j) => j.ouvre) ?? [];
  const horsOuvres = vue?.jours.filter((j) => !j.ouvre && j.caEquipe !== null) ?? [];

  // « En cours » seulement pour le mois qui contient aujourd'hui ; un autre porte son nom.
  const enCours = vue !== null && vue.debut.slice(0, 7) === jourParis(new Date()).slice(0, 7);

  return (
    <>
      <EnTete actif="mois" />
      <main id="contenu">
        {vue === null ? (
          <>
            <h1>{demande === null ? titreEcran('mois') : 'Mois choisi'}</h1>
            <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
          </>
        ) : (
          <>
            <h1>{enCours ? titreEcran('mois') : `CA de ${MOIS.format(new Date(`${vue.debut}T12:00:00Z`))}`}</h1>
            <p className="sous-titre">
              Du {formaterJour(vue.debut)} au {formaterJour(vue.fin)}, heure de Paris, à date (aujourd’hui compris).
            </p>
            <NavigationPeriode
              chemin="/mois"
              jourChoisi={vue.debut}
              precedent={{ jour: decalerJour(vue.debut, -1), libelle: 'Mois précédent' }}
              suivant={{ jour: decalerJour(vue.fin, 1), libelle: 'Mois suivant' }}
              libelleChoix="Mois contenant le"
            />
            <AnomaliesCommerciaux anomalies={anomalies} />
            <h2 id="titre-synthese-mois">Équipe</h2>
            <dl className="synthese" aria-labelledby="titre-synthese-mois">
              <div>
                <dt>CA de l’équipe à date</dt>
                <dd>{formaterEuros(vue.synthese.caEquipe)}</dd>
              </div>
              <div>
                <dt>Projection de fin de mois</dt>
                <dd>
                  {vue.synthese.projection === null || vue.synthese.rythme === null ? (
                    <SansProjection disponibleLe={vue.synthese.projectionDisponibleLe} />
                  ) : (
                    <>
                      {formaterEuros(vue.synthese.projection)}
                      <small>
                        {formaterEuros(vue.synthese.caJoursTermines)} sur les jours terminés, puis {formaterEuros(vue.synthese.rythme)} par jour ouvré
                        (rythme de {accorder(vue.synthese.joursOuvresTermines, 'jour ouvré terminé', 'jours ouvrés terminés')}) sur{' '}
                        {accorder(vue.synthese.joursOuvresRestants, 'jour ouvré restant', 'jours ouvrés restants')}. La journée en cours n’entre pas dans le rythme.
                      </small>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt>Jours ouvrés du mois</dt>
                <dd>
                  {vue.synthese.joursOuvresPeriode}
                  <small>{accorder(vue.synthese.joursOuvresTermines, 'terminé', 'terminés')}, fériés et week-end exclus</small>
                </dd>
              </div>
            </dl>
            <h2>Par commercial</h2>
            <p className="note">
              Une vente : une inscription ou un devis au montant strictement positif. Panier moyen : CA net (désinscriptions déduites) ÷ ventes ; un
              tiret signifie « pas de vente ». Objectifs mensuels : pas encore disponibles, donc ni pourcentage d’atteinte ni reste à faire.
            </p>
            <TableauMois id="titre-mois-equipe" titre="Équipe" lignes={vue.lignes} bloc="equipe" libelleTotal="Total équipe" avecObjectif />
            <h2>Hors équipe</h2>
            <TableauMois
              id="titre-mois-freelances"
              titre="Freelances (hors CA et objectif de l’équipe)"
              lignes={vue.lignes}
              bloc="freelances"
              libelleTotal="Total freelances"
              avecObjectif
            />
            <TableauHorsEquipe id="titre-mois-hors-equipe" lignes={vue.lignes} libelleCa="CA du mois" avecEnAttente avecWeekEnd />
            <h2 id="courbe-jours">CA de l’équipe par jour ouvré</h2>
            <Courbe
              id="courbe-mois"
              titre="CA de l’équipe, jour ouvré par jour ouvré"
              description="Un point par jour ouvré du mois ; les jours à venir n’ont pas de point ; la journée en cours est partielle."
              abscisses={joursOuvres.map((j) => ({ cle: j.jour, libelle: formaterJour(j.jour) + (j.termine ? '' : j.caEquipe === null ? '' : ' (en cours)') }))}
              series={[{ nom: 'CA de l’équipe', valeurs: joursOuvres.map((j) => j.caEquipe) }]}
            />
            <h3 id="titre-hors-ouvres">Week-end et fériés (hors courbe)</h3>
            {horsOuvres.length === 0 ? (
              <p className="note">Aucun jour de week-end ni férié écoulé ce mois-ci.</p>
            ) : (
              <div className="defilement" role="region" aria-labelledby="titre-hors-ouvres" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Jour</th>
                      <th scope="col">Nature</th>
                      <th scope="col" className="nombre">CA de l’équipe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {horsOuvres.map((j) => (
                      <tr key={j.jour}>
                        <th scope="row">{formaterJour(j.jour)}</th>
                        <td>{j.ferie ?? 'Week-end'}</td>
                        <td className="nombre">{formaterEuros(j.caEquipe!)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        <h2 id="comparaisons">Comparaisons à date équivalente</h2>
        {comparaisons === null ? (
          <p role="alert">Comparaisons indisponibles : la base n’a pas répondu.</p>
        ) : (
          <>
            <TableauComparaison id="titre-comparaison-m1" comparaison={comparaisons[0]!} />
            <TableauComparaison id="titre-comparaison-mn1" comparaison={comparaisons[1]!} />
          </>
        )}
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
