import { Repli } from '@/app/_composants/repli';

import { lireMisesAJour } from './actions';

/** Bas d'écran : l'état de chaque outil. */
export const MisesAJour = () => <Repli classe="carte discret" titre="Détail des mises à jour, outil par outil" lire={lireMisesAJour} />;
