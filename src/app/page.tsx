import Link from 'next/link';
import { Suspense } from 'react';

import { ATraiter, QuiVaBien } from '@/app/_aujourdhui/a-traiter';
import { Calcul } from '@/app/_aujourdhui/calcul';
import { CarteJour, CarteMois, CarteSemaine, HorsEquipe } from '@/app/_aujourdhui/cartes';
import { quand } from '@/app/_aujourdhui/fraicheur';
import { CartesJournee, LegendeBarre, TableauJournee, type Bornes } from '@/app/_aujourdhui/journee';
import { CarteAttente, TableauAttente } from '@/app/_composants/attentes';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { ConstatAttente, ConstatEcran } from '@/app/_composants/constat';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { Icone } from '@/app/_composants/icones';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TexteAvecNoms } from '@/app/_composants/nom';
import { CarteNonLue, caToutesVentes } from '@/app/_composants/chiffres';
import { TetePage } from '@/app/_composants/tete';
import { MisesAJour } from '@/app/_replis/mises-a-jour';
import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { composerGroupe, type Groupe } from '@/lib/aujourdhui/journee';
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
 *
 * Lot 9.7b : la page n'attend que les lectures brèves qui décident de sa forme ; chaque carte s'affiche dès
 * que ses chiffres arrivent. L'ordre des appels est celui de la file des lectures : le haut de la page d'abord.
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

  const [caJour, fraicheur, activite, devis, ordre, precedent, journees, anomalies] = await Promise.all([
    lire('CA du jour', () => ca.caJour(jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    lire('activité', () => ca.activiteJour(jour)),
    lire('devis', () => ca.devisJour(jour)),
    lire('ordre des personnes', () => ecran.ordre()),
    lire('jour précédent', () => ecran.jourPrecedent(jour)),
    lire('journées spéciales', () => creerDepotJourneesSupabase().lister()),
    lire('anomalies', () => ca.anomalies()),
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

  const donnees = { jour, ordre, ca: caJour.lignes, activite: activite?.lignes ?? null, devis: devis?.lignes ?? null, soir: null, absences: null, premiersAppels: null };
  const equipe = composerGroupe('equipe', donnees);
  const totalJour = caToutesVentes(caJour.lignes);
  const speciale = journees?.find((j) => j.jour === jour) ?? null;
  // Rien encore aujourd'hui : ni appel, ni vente, ni devis. Un tableau de zéros n'apprendrait rien.
  const commencee = [...caJour.lignes.filter((l) => l.ligne === 'total').map((l) => l.nbTransactions), ...(activite?.lignes ?? []).map((l) => l.nbAppels), ...(devis?.lignes ?? []).flatMap((l) => [l.devisEnvoyes, l.devisSignes])].some((n) => n > 0);
  const pasCommencee = present && activite !== null && devis !== null && !commencee;
  const appelsEnRetard = present ? (fraicheur?.find((f) => f.donnee === 'appels' && f.enRetard) ?? null) : null;
  const court = nomsCourts(equipe.personnes.map((p) => p.nom));
  const annuaire = creerAnnuaire(equipe.personnes.map((p) => ({ id: p.cle, nom: p.nom })), court);
  const retard = present && fraicheur !== null ? phraseRetard(fraicheur, jour) : null;
  const prochaine = fraicheur?.[0]?.prochaineMiseAJour ?? null;

  const constat = siPresent('constat', () => ecran.constat());
  const parSemaine = siPresent('personnes, semaine', () => periodes.parPersonne('semaine', jour));
  const personnesSemaine = parSemaine.then((lignes) => (lignes ?? []).filter((l) => l.bloc === 'equipe' && l.ligne === 'commercial' && l.nom !== null));
  const cartes = present && !pasCommencee;
  const siCartes = <T,>(quoi: string, lecture: () => Promise<T>) => (cartes ? lire(quoi, lecture) : Promise.resolve(null));
  const semaine = siCartes('semaine', () => ecran.avancement('semaine'));
  const semaineTotale = siCartes('semaine, CA total', () => ecran.avancementTotal('semaine'));
  const precedente = siCartes('semaine précédente', () => ca.comparaison('semaine_precedente', null));
  const anDernier = siCartes('an dernier', () => ca.comparaison('semaine_n1', null));
  const mois = siCartes('mois', () => ecran.avancement('mois'));
  const moisTotal = siCartes('mois, CA total', () => ecran.avancementTotal('mois'));
  const aTraiter = siCartes('à traiter', () => ecran.aTraiter());
  const vaBien = siCartes('ce qui va bien', () => ecran.quiVaBien());
  const parMois = siCartes('personnes, mois', () => periodes.parPersonne('mois', jour));
  const absences = lire('absences', () => creerDepotAbsencesSupabase().lister());

  async function leConstat() {
    const [c, personnes] = await Promise.all([constat, personnesSemaine]);
    const nommes = (statut: string) => personnes.filter((l) => l.statut === statut).map((l) => court(l.nom!));
    const phrase = c === null ? null : ((pasCommencee ? phraseMatin(c, precedent) : null) ?? phraseConstat(c, undefined, { decrochent: nommes('decroche'), atteints: nommes('atteint') }, { jour: totalJour, semaine: caToutesVentes(await parSemaine) }));
    return <ConstatEcran code={c?.code} phrase={phrase} retard={retard} annuaire={annuaire} />;
  }

  async function laSemaine() {
    const [a, avant, n1] = await Promise.all([semaine, precedente, anDernier]);
    return a === null ? <CarteNonLue titre="CA de la semaine" /> : <CarteSemaine a={a} precedente={avant} anDernier={n1} />;
  }

  async function laSemaineTotale() {
    const [t, avant, n1] = await Promise.all([semaineTotale, precedente, anDernier]);
    return t === null ? <CarteNonLue titre="CA total de la semaine (toutes les ventes)" /> : <CarteSemaine a={t} pour="total" moisSansObjectif={t.moisSansObjectif} precedente={avant} anDernier={n1} />;
  }

  async function leMois() {
    const a = await mois;
    return a === null ? <CarteNonLue titre="CA du mois" /> : <CarteMois a={a} />;
  }

  async function leMoisTotal() {
    const t = await moisTotal;
    return t === null ? <CarteNonLue titre="CA total du mois" /> : <CarteMois a={t} pour="total" moisSansObjectif={t.moisSansObjectif} />;
  }

  async function carteActions() {
    const [lignes, personnes, duMois] = await Promise.all([aTraiter, personnesSemaine, parMois]);
    const semaines = new Map<string, SemainePersonne>(personnes.map((l) => [l.commercialRecordId!, { ca: l.ca, semainePct: l.atteintPct, moisPct: duMois?.find((m) => m.commercialRecordId === l.commercialRecordId)?.atteintPct ?? null }]));
    return <ATraiter lignes={lignes} court={court} annuaire={annuaire} semaines={semaines} />;
  }

  const succes = async () => <QuiVaBien lignes={await vaBien} court={court} annuaire={annuaire} />;

  async function cartePasCommencee() {
    // Le premier appel habituel ne sert qu'au matin : lu seulement là, sur la semaine du dernier jour ouvré.
    const [rythme, conges] = await Promise.all([precedent === null ? null : lire('premier appel habituel', () => periodes.rythme(precedent.jour)), absences]);
    const premierAppel = rythme?.find((l) => l.ligne === 'moyenne')?.premierAppel ?? null;
    const absents = composerGroupe('equipe', { ...donnees, absences: conges }).personnes.filter((p) => p.retour !== null);
    return (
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
    );
  }

  async function carteJournee() {
    const [conges, soir, bornes, trous, premiersAppels] = await Promise.all([
      absences,
      lire('soir et week-end', () => ecran.soirWeekEnd(jour)),
      lire('journée de travail', lireBornes),
      lire('plus long trou', () => ecran.plusLongsTrous(jour)),
      lire('premiers appels', () => ecran.premiersAppels(jour)),
    ]);
    const groupe = (bloc: 'equipe' | 'freelances'): Groupe => composerGroupe(bloc, { ...donnees, soir, absences: conges, premiersAppels });
    const [deLEquipe, freelances] = [groupe('equipe'), groupe('freelances')];
    const trouEquipe = trous?.find((t) => t.bloc === 'equipe') ?? null;
    return (
      <>
        <section className="carte carte-journee" id="journee" aria-labelledby="t-journee">
          <div className="carte-tete">
            <h2 id="t-journee">
              La journée<span className="hors-telephone">, par commercial</span>
            </h2>
            {appelsEnRetard && <p className="retard">Appels arrêtés à {quand(appelsEnRetard.derniereMiseAJour)}</p>}
            {!appelsEnRetard && <LegendeBarre />}
          </div>
          <TableauJournee groupe={deLEquipe} bornes={bornes} aujourdhui={present} nom="La journée de l’équipe" total="Équipe" toutesVentes={totalJour} trouEquipe={trouEquipe === null ? null : { ...trouEquipe, nom: trouEquipe.nom === null ? null : court(trouEquipe.nom) }} annuaire={annuaire} />
          <CartesJournee groupe={deLEquipe} bornes={bornes} aujourdhui={present} total="Équipe" toutesVentes={totalJour} />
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
    );
  }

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
        {present && (
          <Suspense fallback={<ConstatAttente />}>
            {leConstat()}
          </Suspense>
        )}
        {anomalies !== null && <AnomaliesCommerciaux anomalies={anomalies} />}
        {speciale && (
          <p className="alerte" role="note">
            Journée spéciale : {speciale.libelle}. Elle ne compte ni dans les moyennes d’appels ni dans les alertes d’appels.
          </p>
        )}

        {!pasCommencee && (
          <div className="cartes">
            {present && (
              <Suspense fallback={<CarteAttente classe="carte-semaine" />}>
                {laSemaine()}
              </Suspense>
            )}
            {present && (
              <Suspense fallback={<CarteAttente classe="carte-semaine" />}>
                {laSemaineTotale()}
              </Suspense>
            )}
            <CarteJour jour={jour} ca={equipe.total.ca?.ca ?? null} devis={equipe.total.devis} precedent={precedent} titre={present ? 'CA du jour' : 'CA de la journée'} seule={!present} />
            <CarteJour jour={jour} pour="total" ca={totalJour} precedent={precedent} titre={present ? 'CA total du jour' : 'CA total de la journée'} seule={!present} />
            {present && (
              <Suspense fallback={<CarteAttente classe="carte-mois" />}>
                {leMois()}
              </Suspense>
            )}
            {present && (
              <Suspense fallback={<CarteAttente classe="carte-mois" />}>
                {leMoisTotal()}
              </Suspense>
            )}
          </div>
        )}

        {cartes && (
          <div className="cartes">
            <Suspense fallback={<CarteAttente classe="a-traiter" />}>
              {carteActions()}
            </Suspense>
            <Suspense fallback={<CarteAttente classe="va-bien hors-telephone" />}>
              {succes()}
            </Suspense>
          </div>
        )}

        <Suspense fallback={<TableauAttente titre="La journée" />}>{pasCommencee ? cartePasCommencee() : carteJournee()}</Suspense>

        <details className="carte discret">
          <summary>Ventes hors équipe et total du jour</summary>
          <HorsEquipe lignes={caJour.lignes} total="Total du jour" />
        </details>
        <MisesAJour />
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
