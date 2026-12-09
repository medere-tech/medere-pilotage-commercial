import { creerDepotSupabase } from '@/lib/collecte/depot-supabase';
import { type LigneEtatCollecte, lignesEtatCollectes } from '@/lib/collecte/etat-collectes';

// Lu à chaque requête : jamais d'heure de collecte figée au build.
export const dynamic = 'force-dynamic';

export default async function Accueil() {
  let lignes: LigneEtatCollecte[] | null = null;
  try {
    lignes = lignesEtatCollectes(await creerDepotSupabase().dernieresReussites());
  } catch (erreur) {
    console.error(`accueil : lecture de l’état des collectes impossible : ${(erreur as Error).message}`);
  }

  return (
    <main>
      <h1>Pilotage commercial</h1>
      <h2>Dernière collecte réussie, par source (heure de Paris)</h2>
      {lignes === null ? (
        <p role="alert">État des collectes indisponible : la base n’a pas répondu.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Dernière collecte réussie</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((ligne) => (
              <tr key={ligne.source}>
                <th scope="row">{ligne.libelle}</th>
                <td>{ligne.derniereReussite ?? 'aucune collecte réussie'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
