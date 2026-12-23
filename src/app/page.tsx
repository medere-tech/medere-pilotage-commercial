import Link from 'next/link';

import { ATraiter, QuiVaBien } from '@/app/_aujourdhui/a-traiter';
import { Calcul } from '@/app/_aujourdhui/calcul';
import { CarteJour, CarteMois, CarteSemaine, HorsEquipe } from '@/app/_aujourdhui/cartes';
import { Constat } from '@/app/_aujourdhui/constat';
import { BandeauFraicheur, DetailOutils, enRetard, quand } from '@/app/_aujourdhui/fraicheur';
import { CartesJournee, LegendeBarre, TableauJournee, type Bornes } from '@/app/_aujourdhui/journee';
import { AlertesDuJour } from '@/app/_composants/alertes-du-jour';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { Icone } from '@/app/_composants/icones';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { composerGroupe } from '@/lib/aujourdhui/journee';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { jourDemande } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { formaterHeure, formaterJour } from '@/lib/format/affichage';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { valeurFormulaire } from '@/lib/reglages/validation';
import { decalerJour, heureParis, jourParis } from '@/lib/temps/paris';

// Lu à chaque requête : jamais de chiffre figé au build.
export const dynamic = 'force-dynamic';

/** Chaque lecture a son propre sort : une fonction en panne rend null, est journalisée, et n'efface pas les autres. */
async function lire<T>(quoi: string, lecture: () => Promise<T>): Promise<T | null> {
  try {
    return await lecture();
  } catch (erreur) {
    console.error(`écran aujourd’hui, ${quoi} : ${(erreur as Error).message}`);
    return null;
  }
}

/** Début et fin de la journée de travail (réglages), pour placer les barres. */
async function lireBornes(): Promise<Bornes> {
  const reglages = await creerDepotReglagesSupabase().lire();
  const heure = (cle: string) => {
    const r = reglages.find((x) => x.cle === cle);
    if (!r) throw new Error(`réglage « ${cle} » absent`);
    return valeurFormulaire(r);
  };
  return { debut: heure('heure_debut_journee'), fin: heure('heure_fin_journee') };
}

/**
 * Écran Aujourd'hui (lot 9.1b, maquette) : le constat, la semaine, le jour, le mois, ce qui demande une
 * action, puis la journée par personne. Avec « ?jour= », seule la journée choisie est montrée : le constat
 * et les actions ne valent que pour aujourd'hui. Aucun calcul : chaque chiffre vient de la base.
 */
export default async function Aujourdhui({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const ca = creerLecteurSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const maintenant = new Date();
  const jour = jourDemande((await searchParams).jour) ?? jourParis(maintenant);
  const present = jour === jourParis(maintenant);
  const siPresent = <T,>(quoi: string, lecture: () => Promise<T>) => (present ? lire(quoi, lecture) : Promise.resolve(null));

  const [caJour, fraicheur, constat, semaine, mois, precedente, anDernier, aTraiter, vaBien] = await Promise.all([
    lire('CA du jour', () => ca.caJour(jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    siPresent('constat', () => ecran.constat()),
    siPresent('semaine', () => ecran.avancement('semaine')),
    siPresent('mois', () => ecran.avancement('mois')),
    siPresent('semaine précédente', () => ca.comparaison('semaine_precedente', null)),
    siPresent('an dernier', () => ca.comparaison('semaine_n1', null)),
    siPresent('à traiter', () => ecran.aTraiter()),
    siPresent('ce qui va bien', () => ecran.quiVaBien()),
  ]);
  const [ordre, activite, devis, soir, absences, premiersAppels, trous, precedent, bornes, journees, anomalies, sources] = await Promise.all([
    lire('ordre des personnes', () => ecran.ordre()),
    lire('activité', () => ca.activiteJour(jour)),
    lire('devis', () => ca.devisJour(jour)),
    lire('soir et week-end', () => ecran.soirWeekEnd(jour)),
    lire('absences', () => creerDepotAbsencesSupabase().lister()),
    lire('premiers appels', () => ecran.premiersAppels(jour)),
    lire('plus long trou', () => ecran.plusLongsTrous(jour)),
    lire('jour précédent', () => ecran.jourPrecedent(jour)),
    lire('journée de travail', lireBornes),
    lire('journées spéciales', () => creerDepotJourneesSupabase().lister()),
    lire('anomalies', () => ca.anomalies()),
    lire('mises à jour', () => ca.etatCollectes()),
  ]);

  const tete = (
    <header className="page-tete">
      <div>
        <h1>{titreEcran('jour')}</h1>
        <p>
          {formaterJour(jour)}
          {present && `, ${formaterHeure(heureParis(maintenant))}`}
        </p>
      </div>
      <Link href="/alertes" className="cloche hors-ordinateur">
        <Icone nom="cloche" taille={22} />
        <span className="lecture">{titreEcran('alertes')}</span>
        <AlertesDuJour />
      </Link>
      <BandeauFraicheur fraicheur={fraicheur} />
    </header>
  );

  if (caJour === null) {
    return (
      <>
        <EnTete actif="jour" />
        <main id="contenu" className="aujourdhui">
          {tete}
          <CarteErreur jour={present ? null : jour} />
        </main>
      </>
    );
  }

  const donnees = { jour, ordre, ca: caJour.lignes, activite: activite?.lignes ?? null, devis: devis?.lignes ?? null, soir, absences, premiersAppels };
  const equipe = composerGroupe('equipe', donnees);
  const freelances = composerGroupe('freelances', donnees);
  const speciale = journees?.find((j) => j.jour === jour) ?? null;
  // Rien encore aujourd'hui : ni appel, ni vente, ni devis. Un tableau de zéros n'apprendrait rien.
  const commencee = [...caJour.lignes.filter((l) => l.ligne === 'total').map((l) => l.nbTransactions), ...(activite?.lignes ?? []).map((l) => l.nbAppels), ...(devis?.lignes ?? []).flatMap((l) => [l.devisEnvoyes, l.devisSignes])].some((n) => n > 0);
  const pasCommencee = present && activite !== null && devis !== null && !commencee;
  const trouEquipe = trous?.find((t) => t.bloc === 'equipe') ?? null;
  const appelsEnRetard = present ? (fraicheur?.find((f) => f.donnee === 'appels' && f.enRetard) ?? null) : null;
  const prochaine = fraicheur?.[0]?.prochaineMiseAJour ?? null;
  const absents = equipe.personnes.filter((p) => p.retour !== null);

  return (
    <>
      <EnTete actif="jour" />
      <main id="contenu" className="aujourdhui">
        {tete}
        {!present && (
          <NavigationPeriode
            chemin="/"
            jourChoisi={jour}
            precedent={{ jour: decalerJour(jour, -1), libelle: 'Jour précédent' }}
            suivant={jour < jourParis(maintenant) ? { jour: decalerJour(jour, 1), libelle: 'Jour suivant' } : null}
            libelleChoix="Autre jour"
          />
        )}
        {present && <Constat constat={constat} reessayer={fraicheur !== null && enRetard(fraicheur) !== null} />}
        {anomalies !== null && <AnomaliesCommerciaux anomalies={anomalies} />}
        {speciale && (
          <p className="alerte" role="note">
            Journée spéciale : {speciale.libelle}. Elle ne compte ni dans les moyennes d’appels ni dans les alertes d’appels.
          </p>
        )}

        <div className="cartes">
          {present && (semaine === null ? <CarteNonLue titre="CA de la semaine" /> : <CarteSemaine a={semaine} precedente={precedente} anDernier={anDernier} />)}
          <CarteJour jour={jour} total={equipe.total} precedent={precedent} titre={present ? 'CA du jour' : 'CA de la journée'} />
          {present && (mois === null ? <CarteNonLue titre="CA du mois" /> : <CarteMois a={mois} />)}
        </div>

        {present && (
          <div className="cartes">
            <ATraiter lignes={aTraiter} avecJournee={!pasCommencee} />
            <QuiVaBien lignes={vaBien} />
          </div>
        )}

        {pasCommencee ? (
          <section className="carte pas-commencee" id="journee" aria-labelledby="t-journee">
            <Icone nom="horloge" taille={28} />
            <h2 id="t-journee">Ni appel, ni vente, ni devis pour l’instant.</h2>
            <p>
              Le tableau se remplira aux prochaines mises à jour{prochaine !== null && `, la première à ${quand(prochaine)}`}.
              {absents.length > 0 && ` En congé aujourd’hui : ${absents.map((p) => `${p.nom ?? 'sans nom'} (retour ${formaterJour(p.retour!)})`).join(', ')}.`}
            </p>
            <Link href="/alertes" className="bouton">
              Lire le brief du matin
            </Link>
          </section>
        ) : (
          <>
            <section className="carte carte-journee" id="journee" aria-labelledby="t-journee">
              <div className="carte-tete">
                <h2 id="t-journee">La journée, par commercial</h2>
                {appelsEnRetard && <p className="retard">Appels arrêtés à {quand(appelsEnRetard.derniereMiseAJour)}</p>}
                <LegendeBarre />
              </div>
              <TableauJournee groupe={equipe} bornes={bornes} aujourdhui={present} nom="La journée de l’équipe" total="Équipe" trouEquipe={trouEquipe} />
              <CartesJournee groupe={equipe} bornes={bornes} aujourdhui={present} total="Équipe" trouEquipe={trouEquipe} />
              <Calcul>
                <p>Appels : appels sortants Aircall et Flunter, comptés une seule fois quand les deux outils voient le même. Décrochés : plus de {activite?.seuilDecrocheSecondes ?? '-'} secondes de conversation. Contacts joints : numéros différents parmi les décrochés.</p>
                <p>
                  Plus long trou : plus longue durée sans appel entre deux appels, dans la journée de travail
                  {bornes !== null && ` (de ${formaterHeure(bornes.debut)} à ${formaterHeure(bornes.fin)})`}. Soir et week-end : appels et ventes après la fin de la journée de travail, ou un samedi ou un dimanche.
                </p>
                <p>Tardif : premier appel après l’heure limite des alertes. Ces heures se changent dans la page Réglages.</p>
                <p>Durée des appels Flunter : prise telle que Flunter la donne. On ne sait pas encore si elle inclut la sonnerie.</p>
              </Calcul>
            </section>

            {freelances.personnes.length > 0 && (
              <section className="carte carte-journee" aria-labelledby="t-freelances">
                <div className="carte-tete">
                  <h2 id="t-freelances">Freelances</h2>
                  <p className="note">Suivis à part, non comptés dans le CA de l’équipe</p>
                </div>
                <TableauJournee groupe={freelances} bornes={bornes} aujourdhui={present} nom="La journée des freelances" total={null} trouEquipe={null} />
                <CartesJournee groupe={freelances} bornes={bornes} aujourdhui={present} total={null} trouEquipe={null} />
              </section>
            )}
          </>
        )}

        <details className="carte discret">
          <summary>Ventes hors équipe et total du jour</summary>
          <HorsEquipe lignes={caJour.lignes} />
        </details>
        <details className="carte discret">
          <summary>Détail des mises à jour, outil par outil</summary>
          <DetailOutils sources={sources} />
        </details>
        {present && (
          <details className="carte discret">
            <summary>Voir une autre journée</summary>
            <NavigationPeriode chemin="/" jourChoisi={jour} precedent={{ jour: decalerJour(jour, -1), libelle: 'Jour précédent' }} suivant={null} libelleChoix="Autre jour" />
          </details>
        )}
      </main>
    </>
  );
}

function CarteNonLue({ titre }: { titre: string }) {
  return (
    <section className="carte">
      <h2>{titre}</h2>
      <p role="alert">Chiffre non lu : la base n’a pas répondu.</p>
    </section>
  );
}
