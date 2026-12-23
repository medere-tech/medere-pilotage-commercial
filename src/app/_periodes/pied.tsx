import { HorsEquipe } from '@/app/_aujourdhui/cartes';
import { DetailOutils } from '@/app/_aujourdhui/fraicheur';
import type { EtatSource } from '@/lib/ca/lecteur';
import type { LignePeriode } from '@/lib/periodes/lecteur';

/** Bas d'écran : le reste du CA, pour retrouver le total d'Airtable, puis le détail des mises à jour. */
export function PiedPeriode({ lignes, total, sources }: { lignes: LignePeriode[] | null; total: string; sources: EtatSource[] | null }) {
  return (
    <>
      {lignes !== null && (
        <details className="carte discret">
          <summary>Ventes hors équipe et total</summary>
          <HorsEquipe lignes={lignes} total={total} />
        </details>
      )}
      <details className="carte discret">
        <summary>Détail des mises à jour, outil par outil</summary>
        <DetailOutils sources={sources} />
      </details>
    </>
  );
}
