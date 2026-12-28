import Link from 'next/link';

import { ATraiter, QuiVaBien } from '@/app/_aujourdhui/a-traiter';
import { Calcul } from '@/app/_aujourdhui/calcul';
import { CarteJour, CarteMois, CarteSemaine, HorsEquipe } from '@/app/_aujourdhui/cartes';
import { DetailOutils, quand } from '@/app/_aujourdhui/fraicheur';
import { CartesJournee, LegendeBarre, TableauJournee, type Bornes } from '@/app/_aujourdhui/journee';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { ConstatEcran } from '@/app/_composants/constat';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { Icone } from '@/app/_composants/icones';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TexteAvecNoms } from '@/app/_composants/nom';
import { TetePage } from '@/app/_composants/tete';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { composerGroupe } from '@/lib/aujourdhui/journee';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { jourDemande } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { phraseConstat, phraseMatin, phraseRetard, type SemainePersonne } from '@/lib/constats/phrases';
import { formaterHeure, formaterJour } from '@/lib/format/affichage';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import { creerAnnuaire, nomsCourts } from '@/lib/format/noms';
import { creerLire } from '@/lib/lecture';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { valeurFormulaire } from '@/lib/reglages/validation';
import { decalerJour, heureParis, jourParis } from '@/lib/temps/paris';

// Lu à chaque requête : jamais de chiffre figé au build.
export const dynamic = 'force-dynamic';

const lire = creerLire('écran aujourd’hui');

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
  const periodes = creerLecteurPeriodesSupabase();
  const maintenant = new Date();
  const jour = jourDemande((await searchParams).jour) ?? jourParis(maintenant);
  const present = jour === jourParis(maintenant);
  const siPresent = <T,>(quoi: string, lecture: () => Promise<T>) => (present ? lire(quoi, lecture) : Promise.resolve(null));

  const [caJour, fraicheur, constat, semaine, mois, precedente, anDernier, aTraiter, vaBien, parSemaine, parMois] = await Promise.all([
    lire('CA du jour', () => ca.caJour(jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    siPresent('constat', () => ecran.constat()),
    siPresent('semaine', () => ecran.avancement('semaine')),
    siPresent('mois', () => ecran.avancement('mois')),
    siPresent('semaine précédente', () => ca.comparaison('semaine_precedente', null)),
    siPresent('an dernier', () => ca.comparaison('semaine_n1', null)),
    siPresent('à traiter', () => ecran.aTraiter()),
    siPresent('ce qui va bien', () => ecran.quiVaBien()),
    siPresent('personnes, semaine', () => periodes.parPersonne('semaine', jour)),
    siPresent('personnes, mois', () => periodes.parPersonne('mois', jour)),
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

  const tete = <TetePage titre={titreEcran('jour')} precision={present ? `${formaterJour(jour)}, ${formaterHeure(heureParis(maintenant))}` : formaterJour(jour)} fraicheur={fraicheur} horsLigne={caJour === null} />;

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
  // Le premier appel habituel ne sert qu'au matin : lu seulement là, sur la semaine du dernier jour ouvré.
  const rythme = pasCommencee && precedent !== null ? await lire('premier appel habituel', () => periodes.rythme(precedent.jour)) : null;
  const premierAppel = rythme?.find((l) => l.ligne === 'moyenne')?.premierAppel ?? null;
  const personnesSemaine = (parSemaine ?? []).filter((l) => l.bloc === 'equipe' && l.ligne === 'commercial' && l.nom !== null);
  const court = nomsCourts(equipe.personnes.map((p) => p.nom));
  const annuaire = creerAnnuaire(equipe.personnes.map((p) => ({ id: p.cle, nom: p.nom })), court);
  const nommes = (statut: string) => personnesSemaine.filter((l) => l.statut === statut).map((l) => court(l.nom!));
  const semaines = new Map<string, SemainePersonne>(personnesSemaine.map((l) => [l.commercialRecordId!, { ca: l.ca, semainePct: l.atteintPct, moisPct: parMois?.find((m) => m.commercialRecordId === l.commercialRecordId)?.atteintPct ?? null }]));
  const retard = present && fraicheur !== null ? phraseRetard(fraicheur, jour) : null;
  const phrase = constat === null ? null : ((pasCommencee ? phraseMatin(constat, precedent) : null) ?? phraseConstat(constat, undefined, { decrochent: nommes('decroche'), atteints: nommes('atteint') }));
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
        {present && <ConstatEcran code={constat?.code} phrase={phrase} retard={retard} annuaire={annuaire} />}
        {anomalies !== null && <AnomaliesCommerciaux anomalies={anomalies} />}
        {speciale && (
          <p className="alerte" role="note">
            Journée spéciale : {speciale.libelle}. Elle ne compte ni dans les moyennes d’appels ni dans les alertes d’appels.
          </p>
        )}

        {!pasCommencee && (
        <div className="cartes">
          {present && (semaine === null ? <CarteNonLue titre="CA de la semaine" /> : <CarteSemaine a={semaine} precedente={precedente} anDernier={anDernier} />)}
          <CarteJour jour={jour} total={equipe.total} precedent={precedent} titre={present ? 'CA du jour' : 'CA de la journée'} seule={!present} />
          {present && (mois === null ? <CarteNonLue titre="CA du mois" /> : <CarteMois a={mois} />)}
        </div>
        )}

        {present && !pasCommencee && (
          <div className="cartes">
            <ATraiter lignes={aTraiter} court={court} annuaire={annuaire} semaines={semaines} />
            <QuiVaBien lignes={vaBien} court={court} annuaire={annuaire} />
          </div>
        )}

        {pasCommencee ? (
          <section className="carte pas-commencee" id="journee" aria-labelledby="t-journee">
            <span className="rond">
              <Icone nom="soleil" taille={26} />
            </span>
            <h2 id="t-journee">La journée n’a pas encore commencé.</h2>
            <p>
              {premierAppel !== null && `Le premier appel de l’équipe est passé vers ${premierAppel} en moyenne. `}
              Le tableau se remplira à la mise à jour{prochaine !== null && ` de ${quand(prochaine)}`}.
              {absents.length > 0 && <TexteAvecNoms texte={` En congé aujourd’hui : ${absents.map((p) => `${p.nom ?? 'sans nom'} (retour ${formaterJour(p.retour!)})`).join(', ')}.`} annuaire={annuaire} />}
            </p>
            <Link href="/alertes" className="bouton bouton-second">
              Lire le brief du matin
            </Link>
          </section>
        ) : (
          <>
            <section className="carte carte-journee" id="journee" aria-labelledby="t-journee">
              <div className="carte-tete">
                <h2 id="t-journee">
                  La journée<span className="hors-telephone">, par commercial</span>
                </h2>
                {appelsEnRetard && <p className="retard">Appels arrêtés à {quand(appelsEnRetard.derniereMiseAJour)}</p>}
                {!appelsEnRetard && <LegendeBarre />}
              </div>
              <TableauJournee groupe={equipe} bornes={bornes} aujourdhui={present} nom="La journée de l’équipe" total="Équipe" trouEquipe={trouEquipe === null ? null : { ...trouEquipe, nom: trouEquipe.nom === null ? null : court(trouEquipe.nom) }} annuaire={annuaire} />
              <CartesJournee groupe={equipe} bornes={bornes} aujourdhui={present} total="Équipe" />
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
                  <p className="note">
                    <span className="hors-telephone">Suivis à part, non comptés</span>
                    <span className="hors-ordinateur">Non comptés</span> dans le CA de l’équipe
                  </p>
                </div>
                <TableauJournee groupe={freelances} bornes={bornes} aujourdhui={present} nom="La journée des freelances" total={null} trouEquipe={null} />
                <CartesJournee groupe={freelances} bornes={bornes} aujourdhui={present} total={null} />
              </section>
            )}
          </>
        )}

        <details className="carte discret">
          <summary>Ventes hors équipe et total du jour</summary>
          <HorsEquipe lignes={caJour.lignes} total="Total du jour" />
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
