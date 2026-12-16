import { exigerAcces } from '@/lib/acces/garde';
import { TableauActivite, TableauDevis } from '@/app/_composants/activite';
import { AnomaliesCommerciaux, EtatSources } from '@/app/_composants/etat';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TableauBloc, TableauHorsEquipe } from '@/app/_composants/tableaux';
import {
  jourDemande,
  type AnomalieCommercial,
  type EtatSource,
  type LigneActivite,
  type LigneCa,
  type LigneDevisJour,
} from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { formaterJourLong } from '@/lib/format/affichage';
import { decalerJour } from '@/lib/temps/paris';

// Lu à chaque requête : jamais de chiffre figé au build.
export const dynamic = 'force-dynamic';

/**
 * Écran quotidien (cadrage §4) : CA du jour, puis activité téléphonique et devis du
 * jour par commercial (lot 3), jour de Paris, sélecteur pour revenir en arrière.
 * Chaque bloc a son propre état : une source en panne n'efface pas les autres.
 */
export default async function EcranJour({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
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

  let activite: { jour: string; seuilDecrocheSecondes: string; lignes: LigneActivite[] } | null = null;
  let devis: { jour: string; lignes: LigneDevisJour[] } | null = null;
  try {
    [activite, devis] = await Promise.all([lecteur.activiteJour(demande), lecteur.devisJour(demande)]);
  } catch (erreur) {
    console.error(`écran du jour, activité : ${(erreur as Error).message}`);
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
        <h2 id="activite">Activité téléphonique du jour</h2>
        {activite === null ? (
          <p role="alert">Activité indisponible : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
        ) : (
          <>
            <p className="sous-titre">
              Appels sortants Aircall et Flunter, heure de Paris, doublons retirés (même commercial, même numéro, même minute). Décroché : plus de{' '}
              {activite.seuilDecrocheSecondes} secondes de conversation (réglage modifiable au lot 7). Seuls comptent les appels des
              utilisateurs Aircall et Flunter rattachés à un commercial actif de la table Commerciaux (C25).
            </p>
            <p className="alerte" role="note">
              Durée Flunter non confirmée (Q2) : la durée d’un appel Flunter est prise telle que Flunter la donne ; on ne sait pas encore si elle
              inclut la sonnerie. Décrochés et durées Flunter sont à lire avec cette réserve.
            </p>
            <TableauActivite id="titre-activite-equipe" titre="Équipe (hors « CA seulement »)" lignes={activite.lignes} bloc="equipe" libelleTotal="Total équipe" />
            <TableauActivite id="titre-activite-freelances" titre="Freelances" lignes={activite.lignes} bloc="freelances" libelleTotal="Total freelances" />
          </>
        )}
        <h2 id="devis">Devis du jour</h2>
        {devis === null ? (
          <p role="alert">Devis indisponibles : la base n’a pas répondu.</p>
        ) : (
          <>
            <p className="sous-titre">Devis créés ce jour-là (heure de Paris) et devis signés ce jour-là, table Devis d’Airtable.</p>
            <TableauDevis id="titre-devis-equipe" titre="Équipe" lignes={devis.lignes} bloc="equipe" libelleTotal="Total équipe" />
            <TableauDevis id="titre-devis-freelances" titre="Freelances" lignes={devis.lignes} bloc="freelances" libelleTotal="Total freelances" />
          </>
        )}
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
