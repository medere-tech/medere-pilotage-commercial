import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import type { Absence, CommercialAbsence } from '@/lib/absences/depot-absences';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { afficherJournal } from '@/lib/reglages/affichage';
import type { LigneJournalReglage } from '@/lib/reglages/depot-reglages';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import type { Journee } from '@/lib/journees/validation';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import type { Reglage } from '@/lib/reglages/validation';
import type { TotalObjectifs } from '@/lib/objectifs/depot-objectifs';
import { creerDepotObjectifsSupabase } from '@/lib/objectifs/depot-objectifs-supabase';
import { moisDemande, type Objectif } from '@/lib/objectifs/validation';
import { formaterInstant } from '@/lib/format/affichage';
import { jourParis } from '@/lib/temps/paris';

import { Absences } from './absences';
import { FormulaireReglages } from './formulaire';
import { Journees } from './journees';
import { Objectifs } from './objectifs';

export const dynamic = 'force-dynamic';

const TAILLE_JOURNAL = 50;
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** Page Réglages (lot 7, Q27) : formulaire des réglages et journal de leurs modifications. */
export default async function Reglages({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const depot = creerDepotReglagesSupabase();
  let reglages: Reglage[] | null = null;
  let journal: LigneJournalReglage[] | null = null;
  try {
    [reglages, journal] = await Promise.all([depot.lire(), depot.journal(TAILLE_JOURNAL)]);
  } catch (erreur) {
    console.error(`page réglages : ${(erreur as Error).message}`);
  }
  // Lot 8 bis (C27) : absences des commerciaux, lues à part pour qu'un échec n'empêche pas les réglages.
  const depotAbsences = creerDepotAbsencesSupabase();
  let absences: { commerciaux: CommercialAbsence[]; liste: Absence[] } | null = null;
  try {
    const [commerciaux, liste] = await Promise.all([depotAbsences.commerciaux(), depotAbsences.lister()]);
    absences = { commerciaux, liste };
  } catch (erreur) {
    console.error(`page réglages, absences : ${(erreur as Error).message}`);
  }
  // Lot 9.1b (C34) : journées spéciales, lues à part pour la même raison.
  let journees: Journee[] | null = null;
  try {
    journees = await creerDepotJourneesSupabase().lister();
  } catch (erreur) {
    console.error(`page réglages, journées spéciales : ${(erreur as Error).message}`);
  }

  // Lot 9.2b (C35) : objectifs du mois choisi, lus à part pour la même raison.
  const mois = moisDemande((await searchParams).mois) ?? `${jourParis(new Date()).slice(0, 7)}-01`;
  const nomMois = MOIS_ANNEE.format(new Date(`${mois}T12:00:00Z`));
  let objectifs: { liste: Objectif[]; total: TotalObjectifs } | null = null;
  try {
    const depotObjectifs = creerDepotObjectifsSupabase();
    const [liste, total] = await Promise.all([depotObjectifs.lister(mois), depotObjectifs.total(mois)]);
    objectifs = { liste, total };
  } catch (erreur) {
    console.error(`page réglages, objectifs de ${mois} : ${(erreur as Error).message}`);
  }

  return (
    <>
      <EnTete actif="reglages" />
      <main id="contenu">
        <h1>{titreEcran('reglages')}</h1>
        <p className="sous-titre">
          Modifiables par les personnes autorisées. Chaque modification est journalisée ci-dessous. Heures de Paris.
        </p>
        {reglages === null ? (
          <div className="alerte" role="alert">
            <p>Réglages illisibles : la base n’a pas répondu. Rien ne peut être modifié pour l’instant.</p>
          </div>
        ) : (
          <FormulaireReglages reglages={reglages} />
        )}

        <h2 id="objectifs">Objectifs du mois, par commercial</h2>
        <p className="note">
          Ils servent aux pages Semaine et Mois et à l’alerte de mi-mois. L’objectif d’une semaine est celui du mois ramené à ses jours ouvrés. Tant
          qu’une personne n’a pas d’objectif, son avancement affiche « pas encore disponible ».
        </p>
        <form method="get" action="/reglages#objectifs" className="navigation-periode">
          <label htmlFor="objectifs-mois">Mois</label>
          <input id="objectifs-mois" name="mois" type="month" required defaultValue={mois.slice(0, 7)} />
          <button type="submit">Afficher ce mois</button>
        </form>
        {objectifs === null ? (
          <div className="alerte" role="alert">
            <p>Objectifs illisibles : la base n’a pas répondu. Rien ne peut être saisi pour l’instant.</p>
          </div>
        ) : (
          <Objectifs mois={mois.slice(0, 7)} nomMois={nomMois} objectifs={objectifs.liste} total={objectifs.total} />
        )}

        <h2>Absences des commerciaux</h2>
        <p className="note">
          Jours entiers, dates incluses. Un jour d’absence : pas d’alerte d’appels ni de ligne « sans appel » ce jour-là (le brief affiche « En congé »),
          jour exclu des moyennes d’activité de la semaine et de la série « jours sans vente » de l’alerte. Le CA, les appels du jour, la conversion et
          les objectifs ne changent pas.
        </p>
        {absences === null ? (
          <div className="alerte" role="alert">
            <p>Absences illisibles : la base n’a pas répondu. Rien ne peut être saisi pour l’instant.</p>
          </div>
        ) : (
          <Absences commerciaux={absences.commerciaux} absences={absences.liste} />
        )}

        <h2>Journées spéciales</h2>
        <p className="note">
          Jours où l’équipe n’appelle pas comme d’habitude : congrès, formation. Ces jours ne comptent ni dans les moyennes d’appels ni dans les alertes
          d’appels. Le CA, les objectifs et les jours sans vente ne changent pas.
        </p>
        {journees === null ? (
          <div className="alerte" role="alert">
            <p>Journées spéciales illisibles : la base n’a pas répondu. Rien ne peut être saisi pour l’instant.</p>
          </div>
        ) : (
          <Journees journees={journees} />
        )}

        <h2>Journal des modifications</h2>
        {journal === null ? (
          <p className="note">Journal illisible : la base n’a pas répondu.</p>
        ) : journal.length === 0 ? (
          <p className="note">Aucune modification enregistrée.</p>
        ) : (
          <div className="defilement">
            <table>
              <caption className="note">Les {TAILLE_JOURNAL} dernières modifications, de la plus récente à la plus ancienne. Le journal ne se modifie pas.</caption>
              <thead>
                <tr>
                  <th scope="col">Quand</th>
                  <th scope="col">Qui</th>
                  <th scope="col">Réglage, absence, journée spéciale ou objectif</th>
                  <th scope="col">Avant</th>
                  <th scope="col">Après</th>
                </tr>
              </thead>
              <tbody>
                {journal.map((l) => (
                  <tr key={l.id}>
                    <td>{formaterInstant(new Date(l.modifieLe))}</td>
                    <td>{l.auteur.startsWith('SQL :') ? 'mise à jour technique' : l.auteur}</td>
                    <td>{l.libelle}</td>
                    <td className="nombre">{afficherJournal(l).avant}</td>
                    <td className="nombre">{afficherJournal(l).apres}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  );
}
