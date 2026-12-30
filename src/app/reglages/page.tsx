import Link from 'next/link';

import { Icone } from '@/app/_composants/icones';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { formaterInstant } from '@/lib/format/affichage';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import { creerLire } from '@/lib/lecture';
import { creerDepotObjectifsSupabase } from '@/lib/objectifs/depot-objectifs-supabase';
import { moisDecale, moisDemande } from '@/lib/objectifs/validation';
import { afficherJournal, libelleJournal } from '@/lib/reglages/affichage';
import type { LigneJournalReglage } from '@/lib/reglages/depot-reglages';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { jourParis } from '@/lib/temps/paris';

import { EcranReglages } from './ecran';

export const dynamic = 'force-dynamic';

const TAILLE_JOURNAL = 50;
/** Mois proposés : celui en cours et les trois suivants. */
const MOIS_SUIVANTS = 3;
const lire = creerLire('page réglages');

/** Historique des modifications : tableau sur ordinateur, liste sur téléphone. */
function Historique({ journal, noms }: { journal: LigneJournalReglage[] | null; noms: (string | null)[] }) {
  const lignes = journal?.map((l) => ({
    id: l.id,
    quand: formaterInstant(new Date(l.modifieLe)),
    qui: l.auteur.startsWith('SQL :') ? 'mise à jour technique' : l.auteur,
    quoi: libelleJournal(l, noms),
    ...afficherJournal(l),
  }));
  return (
    <section className="carte carte-modifications" aria-labelledby="t-historique">
      <h2 id="t-historique">Historique des modifications</h2>
      {lignes === undefined ? (
        <p role="alert">Historique illisible : la base n’a pas répondu.</p>
      ) : lignes.length === 0 ? (
        <p className="note">Aucune modification enregistrée.</p>
      ) : (
        <>
          <div className="defilement hors-telephone">
            <table aria-labelledby="t-historique">
              <thead>
                <tr>
                  <th scope="col">Quand</th>
                  <th scope="col">Qui</th>
                  <th scope="col">Réglage</th>
                  <th scope="col">Avant</th>
                  <th scope="col">Après</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map((l) => (
                  <tr key={l.id}>
                    <th scope="row">{l.quand}</th>
                    <td>{l.qui}</td>
                    <td>{l.quoi}</td>
                    <td>{l.avant}</td>
                    <td>
                      <b>{l.apres}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="hors-ordinateur">
            {lignes.map((l) => (
              <li key={l.id}>
                <p className="note">
                  {l.quand}, {l.qui}
                </p>
                <p>
                  <b>{l.quoi}</b>
                </p>
                <p>
                  {l.avant} devient <b>{l.apres}</b>
                </p>
              </li>
            ))}
          </ul>
          {lignes.length === TAILLE_JOURNAL && <p className="note">Les {TAILLE_JOURNAL} dernières modifications.</p>}
        </>
      )}
    </section>
  );
}

/** Page Réglages (lot 9.4a, maquette Reglages et T_Reglages). Chaque partie est lue à part : une panne n'empêche pas les autres. */
export default async function Reglages({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const aujourdhui = jourParis(new Date());
  const moisCourant = `${aujourdhui.slice(0, 7)}-01`;
  const mois = moisDemande((await searchParams).mois) ?? moisCourant;
  // Le mois demandé par l'adresse, et son suivant pour « Reprendre ces objectifs ».
  const lesMois = [...new Set([mois, moisDecale(mois, 1), ...Array.from({ length: MOIS_SUIVANTS + 1 }, (_, i) => moisDecale(moisCourant, i))])];

  const depot = creerDepotReglagesSupabase();
  const depotAbsences = creerDepotAbsencesSupabase();
  const depotObjectifs = creerDepotObjectifsSupabase();
  const [reglages, journal, absences, journees, objectifs, objectifsTotaux] = await Promise.all([
    lire('réglages', () => depot.lire()),
    lire('historique', () => depot.journal(TAILLE_JOURNAL)),
    lire('absences', async () => {
      const [commerciaux, liste] = await Promise.all([depotAbsences.commerciaux(), depotAbsences.lister()]);
      return { commerciaux, liste };
    }),
    lire('journées spéciales', () => creerDepotJourneesSupabase().lister()),
    lire('objectifs', async () => Object.fromEntries(await Promise.all(lesMois.map(async (m) => [m, await depotObjectifs.lister(m)] as const)))),
    lire('objectif mensuel total', () => depotObjectifs.totaux([...lesMois].sort()[0]!)),
  ]);

  return (
    <>
      <EnTete actif="reglages" />
      <main id="contenu" className="aujourdhui reglages">
        <header className="page-tete avec-retour">
          <Link className="retour hors-ordinateur" href="/plus">
            <Icone nom="gauche" taille={22} />
            <span className="lecture">Retour</span>
          </Link>
          <div>
            <h1>{titreEcran('reglages')}</h1>
            <p>modifiables par les personnes autorisées</p>
          </div>
        </header>
        {[reglages, journal, absences, journees, objectifs, objectifsTotaux].every((x) => x === null) ? (
          <CarteErreur action="/reglages" jour={null} />
        ) : (
          <EcranReglages
            donnees={{ reglages, objectifs, objectifsTotaux, absences, journees }}
            moisDepart={mois}
            aujourdhui={aujourdhui}
            historique={<Historique journal={journal} noms={(objectifs?.[mois] ?? []).map((o) => o.nom)} />}
          />
        )}
      </main>
    </>
  );
}
