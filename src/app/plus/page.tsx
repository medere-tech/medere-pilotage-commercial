import Link from 'next/link';

import { AlertesDuJour } from '@/app/_composants/alertes-du-jour';
import { Icone } from '@/app/_composants/icones';
import { Deconnexion, ECRANS } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { ListeFraicheur } from '@/app/_aujourdhui/fraicheur';
import { exigerAcces } from '@/lib/acces/garde';
import type { Fraicheur } from '@/lib/aujourdhui/lecteur';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';

export const dynamic = 'force-dynamic';

const DETAILS: Partial<Record<(typeof ECRANS)[number]['cle'], string>> = {
  commerciaux: 'Une fiche par personne',
  historique: '12 mois face à l’an dernier',
  'devis-clients': 'Devis à relancer et clients à réinscrire',
  reglages: 'Objectif, seuils, absences et journées spéciales',
};

/** Page Plus (téléphone) : les écrans qui ne tiennent pas dans la barre du bas. */
export default async function Plus() {
  // Contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  let fraicheur: Fraicheur[] | null = null;
  try {
    fraicheur = await creerLecteurAujourdhuiSupabase().fraicheur();
  } catch (erreur) {
    console.error(`page plus : ${(erreur as Error).message}`);
  }
  return (
    <>
      <EnTete actif="plus" />
      <main id="contenu">
        <h1>Plus</h1>
        <ul className="carte liste-ecrans">
          {ECRANS.filter((e) => !e.barre).map((e) => (
            <li key={e.cle}>
              <Link href={e.chemin}>
                <Icone nom={e.icone} />
                <span>
                  <b>{e.libelle}</b>
                  {e.cle === 'alertes' ? <AlertesDuJour forme="phrase" /> : <span className="note">{DETAILS[e.cle]}</span>}
                </span>
                <Icone nom="droite" />
              </Link>
            </li>
          ))}
        </ul>
        <section className="carte" aria-labelledby="t-maj">
          <h2 id="t-maj">Mise à jour des données</h2>
          <ListeFraicheur fraicheur={fraicheur} />
        </section>
        <Deconnexion />
      </main>
    </>
  );
}
