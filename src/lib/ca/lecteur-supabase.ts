import 'server-only';

import { garderLectures } from '@/lib/lectures-gardees';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';

import { creerLecteurTableauDeBord, type LecteurTableauDeBord } from './lecteur';

/** Lecteur des écrans, gardé jusqu'à la collecte suivante. L'état des outils change aussi quand une collecte échoue : lu à chaque fois. */
export const creerLecteurSupabase = (): LecteurTableauDeBord => garderLectures('ca', creerLecteurTableauDeBord(creerTransportEcrans()), ['etatCollectes']);
