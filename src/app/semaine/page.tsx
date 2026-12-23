import { exigerAcces } from '@/lib/acces/garde';
import { ReservesAppels, SansProjection, TableauComparaison, TableauMoyennes } from '@/app/_composants/comparaisons';
import { AnomaliesCommerciaux, EtatSources } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TableauBloc, TableauHorsEquipe } from '@/app/_composants/tableaux';
import { jourDemande, type AnomalieCommercial, type Comparaison, type EtatSource, type LecteurTableauDeBord } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

type Vue = Awaited<ReturnType<LecteurTableauDeBord['caSemaine']>>;
type Moyennes = Awaited<ReturnType<LecteurTableauDeBord['moyennesActivite']>>;

/** Vue semaine (lundi à dimanche) : CA de l'équipe face à l'objectif, reste à faire, projection en jours ouvrés. */
export default async function VueSemaine({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurSupabase();
  const demande = jourDemande((await searchParams).jour);

  let vue: Vue | null = null;
  let sources: EtatSource[] | null = null;
  let anomalies: AnomalieCommercial[] = [];
  try {
    [vue, sources, anomalies] = await Promise.all([lecteur.caSemaine(demande), lecteur.etatCollectes(), lecteur.anomalies()]);
  } catch (erreur) {
    console.error(`vue semaine : ${(erreur as Error).message}`);
  }

  // Chaque bloc a son propre état : une fonction en panne n'efface pas les autres.
  let comparaisons: Comparaison[] | null = null;
  try {
    comparaisons = await Promise.all([lecteur.comparaison('semaine_precedente', demande), lecteur.comparaison('semaine_n1', demande)]);
  } catch (erreur) {
    console.error(`vue semaine, comparaisons : ${(erreur as Error).message}`);
  }
  let moyennes: Moyennes | null = null;
  try {
    moyennes = await lecteur.moyennesActivite(demande);
  } catch (erreur) {
    console.error(`vue semaine, moyennes d’activité : ${(erreur as Error).message}`);
  }
  const aircallNonConfiguree = sources?.some((s) => s.source === 'aircall' && s.nonConfiguree) ?? false;

  // « En cours » seulement pour la semaine qui contient aujourd'hui ; une autre porte ses dates.
  const aujourdhui = jourParis(new Date());
  const enCours = vue !== null && vue.lundi <= aujourdhui && aujourdhui <= vue.dimanche;

  return (
    <>
      <EnTete actif="semaine" />
      <main id="contenu">
        {vue === null ? (
          <>
            <h1>{demande === null ? titreEcran('semaine') : 'Semaine choisie'}</h1>
            <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
          </>
        ) : (
          <>
            <h1>{enCours ? titreEcran('semaine') : `Semaine du ${formaterJour(vue.lundi)} au ${formaterJour(vue.dimanche)}`}</h1>
            <p className="sous-titre">
              {enCours && `Du ${formaterJour(vue.lundi)} au ${formaterJour(vue.dimanche)}. `}
              Heure de Paris. Les ventes du samedi et du dimanche
              comptent dans la semaine.
            </p>
            <NavigationPeriode
              chemin="/semaine"
              jourChoisi={vue.lundi}
              precedent={{ jour: decalerJour(vue.lundi, -7), libelle: 'Semaine précédente' }}
              suivant={{ jour: decalerJour(vue.lundi, 7), libelle: 'Semaine suivante' }}
              libelleChoix="Semaine contenant le"
            />
            <AnomaliesCommerciaux anomalies={anomalies} />
            <h2 id="titre-objectif">Objectif de l’équipe</h2>
            <dl className="synthese" aria-labelledby="titre-objectif">
              <div>
                <dt>CA de l’équipe</dt>
                <dd>{formaterEuros(vue.synthese.caEquipe)}</dd>
              </div>
              <div>
                <dt>Objectif de la semaine</dt>
                <dd>
                  {vue.synthese.objectif === null ? 'non défini' : formaterEuros(vue.synthese.objectif)}
                  <small>minimum, modifiable dans la page Réglages</small>
                </dd>
              </div>
              <div>
                <dt>Reste à faire</dt>
                <dd>{vue.synthese.resteAFaire === null ? 'non calculable' : formaterEuros(vue.synthese.resteAFaire)}</dd>
              </div>
              <div>
                <dt>Projection de fin de semaine</dt>
                <dd>
                  {vue.synthese.projection === null || vue.synthese.rythme === null ? (
                    <SansProjection disponibleLe={vue.synthese.projectionDisponibleLe} />
                  ) : (
                    <>
                      {formaterEuros(vue.synthese.projection)}
                      <small>
                        {formaterEuros(vue.synthese.caJoursTermines)} sur les jours terminés, puis {formaterEuros(vue.synthese.rythme)} par
                        jour ouvré (rythme de {accorder(vue.synthese.joursOuvresTermines, 'jour ouvré terminé', 'jours ouvrés terminés')}) sur{' '}
                        {accorder(vue.synthese.joursOuvresRestants, 'jour ouvré restant', 'jours ouvrés restants')}. La journée en cours n’entre pas dans le rythme.
                      </small>
                    </>
                  )}
                </dd>
              </div>
            </dl>
            <h2>Par commercial</h2>
            <TableauBloc id="titre-equipe" titre="Équipe" lignes={vue.lignes} bloc="equipe" libelleCa="CA de la semaine" libelleTotal="Total équipe" avecWeekEnd />
            <h2>Hors équipe</h2>
            <TableauBloc id="titre-freelances" titre="Freelances (hors CA et objectif de l’équipe)" lignes={vue.lignes} bloc="freelances" libelleCa="CA de la semaine" libelleTotal="Total freelances" avecWeekEnd />
            <TableauHorsEquipe id="titre-hors-equipe" lignes={vue.lignes} libelleCa="CA de la semaine" avecEnAttente avecWeekEnd />
          </>
        )}
        <h2 id="comparaisons">Comparaisons à périmètre égal</h2>
        {comparaisons === null ? (
          <p role="alert">Comparaisons indisponibles : la base n’a pas répondu.</p>
        ) : (
          <>
            <p className="sous-titre">
              Même nombre de jours ouvrés terminés de chaque côté (lundi au vendredi hors fériés, journée en cours exclue). Le CA du week-end reste
              dans sa colonne « dont week-end » ci-dessus.
            </p>
            <TableauComparaison id="titre-comparaison-s1" comparaison={comparaisons[0]!} />
            <TableauComparaison id="titre-comparaison-n1" comparaison={comparaisons[1]!} />
          </>
        )}
        <h2 id="moyennes">Moyennes d’activité de la semaine</h2>
        {moyennes === null ? (
          <p role="alert">Moyennes d’activité indisponibles : la base n’a pas répondu.</p>
        ) : (
          <>
            <p className="sous-titre">
              Sur {accorder(moyennes.joursOuvresTermines, 'jour ouvré terminé', 'jours ouvrés terminés')} de la semaine (appels sortants Aircall et
              Flunter, doublons retirés) : total ÷ nombre de jours ouvrés terminés. L’heure moyenne du premier appel ne porte que sur les jours avec au
              moins un appel (nombre entre parenthèses). Les appels du week-end et des fériés sont comptés à part. « CA seulement » exclu.
            </p>
            <ReservesAppels aircallNonConfiguree={aircallNonConfiguree} />
            <TableauMoyennes id="titre-moyennes-equipe" titre="Équipe (hors « CA seulement »)" lignes={moyennes.lignes} bloc="equipe" />
            <TableauMoyennes id="titre-moyennes-freelances" titre="Freelances" lignes={moyennes.lignes} bloc="freelances" />
          </>
        )}
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
