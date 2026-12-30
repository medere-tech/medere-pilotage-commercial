import 'server-only';

import { fraicheurCourante, garderLectures } from '@/lib/lectures-gardees';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';

import { creerLecteurAujourdhui, type LecteurAujourdhui } from './lecteur';

/** Lecteur de l'écran KPI du jour (lot 9.1b), gardé jusqu'à la collecte suivante, sauf la fraîcheur et le nombre d'alertes. */
export const creerLecteurAujourdhuiSupabase = (): LecteurAujourdhui => ({
  ...garderLectures('aujourdhui', creerLecteurAujourdhui(creerTransportEcrans()), ['nbAlertes']),
  fraicheur: fraicheurCourante,
});
