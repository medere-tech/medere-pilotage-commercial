import { EnTete } from '@/app/_composants/navigation';
import type { Absence, CommercialAbsence } from '@/lib/absences/depot-absences';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { afficherValeurReglage } from '@/lib/reglages/affichage';
import type { LigneJournalReglage } from '@/lib/reglages/depot-reglages';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import type { Reglage } from '@/lib/reglages/validation';
import { formaterInstant, formaterJour } from '@/lib/format/affichage';

import { Absences } from './absences';
import { FormulaireReglages } from './formulaire';

export const dynamic = 'force-dynamic';

/** Absence du journal : « du lundi 21/12 au mardi 22/12 » ; « aucune » quand il n'y a rien (ajout, suppression). */
function periode(a: LigneJournalReglage['absenceAvant']): string {
  return a ? `du ${formaterJour(a.du)} au ${formaterJour(a.au)}` : 'aucune';
}
const avant = (l: LigneJournalReglage) => (l.objet === 'absence' ? periode(l.absenceAvant) : afficherValeurReglage(l.ancienneValeur ?? '', l.unite));
const apres = (l: LigneJournalReglage) => (l.objet === 'absence' ? periode(l.absenceApres) : afficherValeurReglage(l.nouvelleValeur ?? '', l.unite));

const TAILLE_JOURNAL = 50;

/** Page Réglages (lot 7, Q27) : formulaire des réglages et journal de leurs modifications. */
export default async function Reglages() {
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

  return (
    <>
      <EnTete actif="reglages" />
      <main id="contenu">
        <h1>Réglages</h1>
        <p className="sous-titre">
          Modifiables par les personnes autorisées. Chaque modification est journalisée ci-dessous. Heures de Paris. Les objectifs mensuels n’ont pas de
          formulaire : leur source n’est pas encore choisie.
        </p>
        {reglages === null ? (
          <div className="alerte" role="alert">
            <p>Réglages illisibles : la base n’a pas répondu. Rien ne peut être modifié pour l’instant.</p>
          </div>
        ) : (
          <FormulaireReglages reglages={reglages} />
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
                  <th scope="col">Réglage ou absence</th>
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
                    <td className="nombre">{avant(l)}</td>
                    <td className="nombre">{apres(l)}</td>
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
