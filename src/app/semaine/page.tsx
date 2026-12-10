import { AnomaliesCommerciaux, EtatSources } from '@/app/_composants/etat';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TableauBloc, TableauHorsEquipe } from '@/app/_composants/tableaux';
import { jourDemande, type AnomalieCommercial, type EtatSource, type LecteurTableauDeBord } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { formaterEuros, formaterJourCourt, formaterJourLong } from '@/lib/format/affichage';
import { decalerJour } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

type Vue = Awaited<ReturnType<LecteurTableauDeBord['caSemaine']>>;

/** Vue semaine (lundi à dimanche) : CA de l'équipe face à l'objectif, reste à faire, projection en jours ouvrés. */
export default async function VueSemaine({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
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

  return (
    <>
      <EnTete actif="semaine" />
      <main id="contenu">
        {vue === null ? (
          <>
            <h1>CA de la semaine</h1>
            <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
          </>
        ) : (
          <>
            <h1>
              Semaine du {formaterJourCourt(vue.lundi)} au {formaterJourCourt(vue.dimanche)}
            </h1>
            <p className="sous-titre">
              Du {formaterJourLong(vue.lundi)} au {formaterJourLong(vue.dimanche)}, heure de Paris. Les ventes du samedi et du dimanche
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
                  <small>minimum, réglage de la base</small>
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
                    'Projection disponible demain'
                  ) : (
                    <>
                      {formaterEuros(vue.synthese.projection)}
                      <small>
                        {formaterEuros(vue.synthese.caJoursTermines)} sur les jours terminés, puis {formaterEuros(vue.synthese.rythme)} par
                        jour ouvré (rythme de {vue.synthese.joursOuvresTermines} jour(s) ouvré(s) terminé(s)) sur{' '}
                        {vue.synthese.joursOuvresRestants} jour(s) ouvré(s) restant(s). La journée en cours n’entre pas dans le rythme.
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
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
