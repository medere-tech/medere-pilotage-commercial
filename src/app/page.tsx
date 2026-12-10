import { AnomaliesCommerciaux, EtatSources } from '@/app/_composants/etat';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TableauBloc, TableauHorsEquipe } from '@/app/_composants/tableaux';
import { jourDemande, type AnomalieCommercial, type EtatSource, type LigneCa } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { formaterJourLong } from '@/lib/format/affichage';
import { decalerJour } from '@/lib/temps/paris';

// Lu à chaque requête : jamais de chiffre figé au build.
export const dynamic = 'force-dynamic';

/** Écran quotidien : CA du jour par commercial (cadrage §4), jour de Paris, sélecteur pour revenir en arrière. */
export default async function EcranJour({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const lecteur = creerLecteurSupabase();
  const demande = jourDemande((await searchParams).jour);

  let ecran: { jour: string; lignes: LigneCa[] } | null = null;
  let sources: EtatSource[] | null = null;
  let anomalies: AnomalieCommercial[] = [];
  try {
    [ecran, sources, anomalies] = await Promise.all([lecteur.caJour(demande), lecteur.etatCollectes(), lecteur.anomalies()]);
  } catch (erreur) {
    console.error(`écran du jour : ${(erreur as Error).message}`);
  }

  return (
    <>
      <EnTete actif="jour" />
      <main id="contenu">
        {ecran === null ? (
          <>
            <h1>CA du jour</h1>
            <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
          </>
        ) : (
          <>
            <h1>CA du {formaterJourLong(ecran.jour)}</h1>
            <p className="sous-titre">CA net (inscriptions moins désinscriptions) daté par la date de comptabilisation, heure de Paris.</p>
            <NavigationPeriode
              chemin="/"
              jourChoisi={ecran.jour}
              precedent={{ jour: decalerJour(ecran.jour, -1), libelle: 'Jour précédent' }}
              suivant={{ jour: decalerJour(ecran.jour, 1), libelle: 'Jour suivant' }}
              libelleChoix="Autre jour"
            />
            <AnomaliesCommerciaux anomalies={anomalies} />
            <TableauBloc id="titre-equipe" titre="Équipe" lignes={ecran.lignes} bloc="equipe" libelleCa="CA du jour" libelleTotal="Total équipe" />
            <h2>Hors équipe</h2>
            <TableauBloc id="titre-freelances" titre="Freelances (hors CA et objectif de l’équipe)" lignes={ecran.lignes} bloc="freelances" libelleCa="CA du jour" libelleTotal="Total freelances" />
            <TableauHorsEquipe id="titre-hors-equipe" lignes={ecran.lignes} libelleCa="CA du jour" avecEnAttente />
          </>
        )}
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
