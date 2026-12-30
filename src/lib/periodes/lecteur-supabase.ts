import 'server-only';

import { garderLectures } from '@/lib/lectures-gardees';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';

import { creerLecteurPeriodes, type LecteurPeriodes } from './lecteur';

/** Lecteur de Semaine, Mois et Historique (lot 9.2b), gardé jusqu'à la collecte suivante. */
export const creerLecteurPeriodesSupabase = (): LecteurPeriodes => garderLectures('periodes', creerLecteurPeriodes(creerTransportEcrans()));
