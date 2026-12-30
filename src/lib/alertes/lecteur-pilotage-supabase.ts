import 'server-only';

import { garderLectures } from '@/lib/lectures-gardees';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';

import { creerLecteurPilotage, type LecteurPilotage } from './lecteur-pilotage';

/** Lecteur des écrans du lot 5, gardé jusqu'à la collecte suivante. Le journal des alertes et les réglages changent sans collecte : lus à chaque fois. */
export const creerLecteurPilotageSupabase = (): LecteurPilotage => garderLectures('pilotage', creerLecteurPilotage(creerTransportEcrans()), ['journal', 'executions', 'controlesBrief', 'reglages']);
