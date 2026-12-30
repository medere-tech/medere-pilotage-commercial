import 'server-only';

import { garderLectures } from '@/lib/lectures-gardees';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';

import { creerLecteurKpi, type LecteurKpi } from './lecteur-kpi';

/** Lecteur de la Vue détaillée et des fiches (lot 6), gardé jusqu'à la collecte suivante, sauf les réglages. */
export const creerLecteurKpiSupabase = (): LecteurKpi => garderLectures('kpi', creerLecteurKpi(creerTransportEcrans()), ['reglages']);
