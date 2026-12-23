import Link from 'next/link';

import { BandeauFraicheur } from '@/app/_aujourdhui/fraicheur';
import type { Fraicheur } from '@/lib/aujourdhui/lecteur';

import { AlertesDuJour } from './alertes-du-jour';
import { Icone } from './icones';
import { titreEcran } from './menu';

/** En-tête d'un écran : titre, précision, alertes sur téléphone, heures de mise à jour. */
export function TetePage({ titre, precision, fraicheur }: { titre: string; precision: string | null; fraicheur: Fraicheur[] | null }) {
  return (
    <header className="page-tete">
      <div>
        <h1>{titre}</h1>
        {precision !== null && <p>{precision}</p>}
      </div>
      <Link href="/alertes" className="cloche hors-ordinateur">
        <Icone nom="cloche" taille={22} />
        <span className="lecture">{titreEcran('alertes')}</span>
        <AlertesDuJour />
      </Link>
      <BandeauFraicheur fraicheur={fraicheur} />
    </header>
  );
}
