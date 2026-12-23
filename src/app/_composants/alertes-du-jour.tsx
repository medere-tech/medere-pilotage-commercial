import { cache, Suspense } from 'react';

import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { accorder } from '@/lib/format/accords';

/** Alertes déclenchées aujourd'hui. Le contrôle d'accès est refait ici : cette lecture n'appartient à aucune page. */
export const nbAlertesDuJour = cache(async (): Promise<number> => {
  await exigerAcces();
  return creerLecteurAujourdhuiSupabase().nbAlertes();
});

async function Lire({ forme }: { forme: 'pastille' | 'phrase' }) {
  let nb: number | null = null;
  try {
    nb = await nbAlertesDuJour();
  } catch (erreur) {
    // Un menu sans pastille reste utilisable ; la page Alertes dit elle-même si la base ne répond pas.
    console.error(`menu, alertes du jour : ${(erreur as Error).message}`);
  }
  if (nb === null) return null;
  const texte = nb === 0 ? 'aucune alerte aujourd’hui' : `${accorder(nb, 'alerte', 'alertes')} aujourd’hui`;
  if (forme === 'phrase') return <span className="note">{texte.charAt(0).toUpperCase() + texte.slice(1)}</span>;
  if (nb === 0) return null;
  return (
    <span className="pastille">
      <span aria-hidden="true">{nb}</span>
      <span className="lecture">, {texte}</span>
    </span>
  );
}

/** Lu à part : une base lente ou en panne ne retarde ni n'empêche le menu. */
export function AlertesDuJour({ forme = 'pastille' }: { forme?: 'pastille' | 'phrase' }) {
  return (
    <Suspense fallback={null}>
      <Lire forme={forme} />
    </Suspense>
  );
}
