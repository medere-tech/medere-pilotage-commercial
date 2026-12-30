import { AlertesDuJour } from '@/app/_composants/alertes-du-jour';
import { Icone } from '@/app/_composants/icones';
import { LienPrecharge } from '@/app/_composants/lien-precharge';
import { Deconnexion, ECRANS, rangDePreparation } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { ListeFraicheur } from '@/app/_aujourdhui/fraicheur';
import { exigerAcces } from '@/lib/acces/garde';
import type { Fraicheur } from '@/lib/aujourdhui/lecteur';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';

export const dynamic = 'force-dynamic';

/** Dans l'ordre de la maquette. Le nombre d'alertes du jour tient lieu de détail pour Alertes. */
const LIENS: [(typeof ECRANS)[number]['cle'], string | null][] = [
  ['alertes', null],
  ['commerciaux', 'Une fiche par personne'],
  ['historique', '12 mois face à l’an dernier'],
  ['devis-clients', 'Devis en attente et clients à réinscrire'],
  ['reglages', 'Objectifs, alertes, absences'],
];

/** Page Plus (téléphone) : les écrans qui ne tiennent pas dans la barre du bas. */
export default async function Plus() {
  // Contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  const email = await exigerAcces();
  let fraicheur: Fraicheur[] | null = null;
  try {
    fraicheur = await creerLecteurAujourdhuiSupabase().fraicheur();
  } catch (erreur) {
    console.error(`page plus : ${(erreur as Error).message}`);
  }
  return (
    <>
      <EnTete actif="plus" />
      <main id="contenu" className="aujourdhui page-plus">
        <TetePage titre="Plus" precision={`Connexion : ${email}`} fraicheur={fraicheur} fraicheurTelephone={false} />
        <ul className="carte liste-ecrans">
          {LIENS.map(([cle, detail]) => {
            const e = ECRANS.find((x) => x.cle === cle)!;
            return (
              <li key={cle}>
                <LienPrecharge href={e.chemin} rang={rangDePreparation(cle, 'plus')}>
                  <Icone nom={e.icone} />
                  <span>
                    <b>{e.libelle}</b> {detail === null ? <AlertesDuJour forme="phrase" /> : <span className="note">{detail}</span>}
                  </span>
                  <Icone nom="droite" />
                </LienPrecharge>
              </li>
            );
          })}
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
