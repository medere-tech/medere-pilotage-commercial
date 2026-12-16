import { EnTete } from '@/app/_composants/navigation';
import { exigerAcces } from '@/lib/acces/garde';
import { afficherValeurReglage } from '@/lib/reglages/affichage';
import type { LigneJournalReglage } from '@/lib/reglages/depot-reglages';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import type { Reglage } from '@/lib/reglages/validation';
import { formaterDateHeureParis } from '@/lib/temps/paris';

import { FormulaireReglages } from './formulaire';

export const dynamic = 'force-dynamic';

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

  return (
    <>
      <EnTete actif="reglages" />
      <main id="contenu">
        <h1>Réglages</h1>
        <p className="sous-titre">
          Modifiables par les personnes autorisées. Chaque modification est journalisée ci-dessous. Heures de Paris. Les objectifs mensuels n’ont pas de
          formulaire : leur source attend la réponse de Laura (Q7).
        </p>
        {reglages === null ? (
          <div className="alerte" role="alert">
            <p>Réglages illisibles : la base n’a pas répondu. Rien ne peut être modifié pour l’instant.</p>
          </div>
        ) : (
          <FormulaireReglages reglages={reglages} />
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
                  <th scope="col">Réglage</th>
                  <th scope="col">Avant</th>
                  <th scope="col">Après</th>
                </tr>
              </thead>
              <tbody>
                {journal.map((l) => (
                  <tr key={l.id}>
                    <td>{formaterDateHeureParis(new Date(l.modifieLe))}</td>
                    <td>{l.auteur}</td>
                    <td>{l.libelle}</td>
                    <td className="nombre">{afficherValeurReglage(l.ancienneValeur, l.unite)}</td>
                    <td className="nombre">{afficherValeurReglage(l.nouvelleValeur, l.unite)}</td>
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
