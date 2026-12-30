import { HorsEquipe } from '@/app/_aujourdhui/cartes';
import { MisesAJour } from '@/app/_replis/mises-a-jour';
import type { LignePeriode } from '@/lib/periodes/lecteur';

/** Bas d'écran : le reste du CA, pour retrouver le total d'Airtable, puis le détail des mises à jour. */
export function PiedPeriode({ lignes, total }: { lignes: LignePeriode[] | null; total: string }) {
  return (
    <>
      {lignes !== null && (
        <details className="carte discret">
          <summary>Ventes hors équipe et total</summary>
          <HorsEquipe lignes={lignes} total={total} />
        </details>
      )}
      <MisesAJour />
    </>
  );
}
