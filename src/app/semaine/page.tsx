import { Suspense } from 'react';

import { quand } from '@/app/_aujourdhui/fraicheur';
import { CarteAttente, TableauAttente } from '@/app/_composants/attentes';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { CarteNonLue, caToutesVentes, Chiffre, Ecart, ligneDe, type Pour } from '@/app/_composants/chiffres';
import { TableauComparaison } from '@/app/_composants/comparaisons';
import { ConstatAttente, ConstatEcran } from '@/app/_composants/constat';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { Repli } from '@/app/_composants/repli';
import { TetePage } from '@/app/_composants/tete';
import { lireAppelsHorsJoursOuvres } from '@/app/_replis/actions';
import { CarteCa } from '@/app/_periodes/equipe';
import { Freelances, Personnes } from '@/app/_periodes/personnes';
import { PiedPeriode } from '@/app/_periodes/pied';
import { JourParJour, RythmeAppels } from '@/app/_periodes/semaine';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import type { Avancement } from '@/lib/aujourdhui/lecteur';
import { jourDemande, type Comparaison } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { CA_TOTAL, phraseRetard } from '@/lib/constats/phrases';
import { nommerJours, phrasePeriode, raisonN1 } from '@/lib/constats/phrases-periodes';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import type { LignePeriode } from '@/lib/periodes/lecteur';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { valeurFormulaire } from '@/lib/reglages/validation';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('écran semaine');

/** Seuils « à surveiller », pour les écrire en toutes lettres. */
async function lireSeuils() {
  const reglages = await creerDepotReglagesSupabase().lire();
  const de = (cle: string) => {
    const r = reglages.find((x) => x.cle === cle);
    if (!r) throw new Error(`réglage « ${cle} » absent`);
    return r;
  };
  return { ecart: de('seuil_ecart_net_pct').valeur, limite: valeurFormulaire(de('heure_limite_premier_appel')) };
}

const montantAlors = (reference: string | null) => {
  return reference === null ? null : <small className="hors-telephone">{formaterEuros(reference)} au même stade</small>;
};

const alors = (c: Comparaison | null, pour: Pour) => (c?.disponible ? (ligneDe(c, pour)?.caReference ?? null) : null);

/**
 * Semaine en cours (lot 9.2b, maquette) : le constat, l'équipe face à son objectif, jour par jour, puis
 * par personne, et le rythme d'appels. « ?jour= » montre la semaine de ce jour. Aucun calcul :
 * chaque chiffre vient de la base (C28, C35 à C40).
 */
export default async function Semaine({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const ca = creerLecteurSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const periodes = creerLecteurPeriodesSupabase();
  const aujourdhui = jourParis(new Date());
  const demande = jourDemande((await searchParams).jour);
  const jour = demande ?? aujourdhui;

  const [a, lignes, fraicheur, anomalies] = await Promise.all([
    lire('équipe', () => ecran.avancement('semaine', jour)),
    lire('par personne', () => periodes.parPersonne('semaine', jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    lire('anomalies', () => ca.anomalies()),
  ]);
  if (a === null || lignes === null) {
    return (
      <>
        <EnTete actif="semaine" />
        <main id="contenu" className="aujourdhui">
          <TetePage titre={demande === null ? titreEcran('semaine') : 'Semaine choisie'} precision={null} fraicheur={fraicheur} horsLigne />
          <CarteErreur action="/semaine" jour={demande} />
        </main>
      </>
    );
  }
  const enCours = a.debut <= aujourdhui && aujourdhui <= a.fin;
  const finie = a.fin < aujourdhui;
  const dates = `du ${formaterJour(a.debut)} au ${formaterJour(a.fin)}`;
  const duree = accorder(a.joursOuvres, 'jour ouvré', 'jours ouvrés');
  const equipe = lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total') ?? null;
  const total = caToutesVentes(lignes);
  const appels = enCours ? (fraicheur?.find((f) => f.donnee === 'appels' && f.enRetard) ?? null) : null;
  const navigation = (
    <NavigationPeriode
      chemin="/semaine"
      jourChoisi={a.debut}
      precedent={{ jour: decalerJour(a.debut, -7), libelle: 'Semaine précédente' }}
      suivant={{ jour: decalerJour(a.debut, 7), libelle: 'Semaine suivante' }}
      libelleChoix="Semaine contenant le"
    />
  );
  const tete = <TetePage titre={enCours ? titreEcran('semaine') : `Semaine ${dates}`} precision={enCours ? `${dates}, ${duree}` : duree} fraicheur={fraicheur} />;

  if (a.debut > aujourdhui) {
    return (
      <>
        <EnTete actif="semaine" />
        <main id="contenu" className="aujourdhui">
          {tete}
          {navigation}
          <section className="carte pas-commencee">
            <h2>Cette semaine n’a pas commencé.</h2>
            <p>Ses chiffres arriveront à partir du {formaterJour(a.debut)}.</p>
          </section>
        </main>
      </>
    );
  }

  // Ordre des lectures : le haut de la page d'abord (src/lib/lectures-gardees.ts).
  const constat = lire('constat', () => periodes.constat('semaine', jour));
  const totalLu = lire('CA total', () => ecran.avancementTotal('semaine', jour));
  const jours = lire('jour par jour', () => periodes.joursSemaine(jour));
  const precedente = lire('semaine précédente', () => ca.comparaison('semaine_precedente', jour));
  const anDernier = lire('an dernier', () => ca.comparaison('semaine_n1', jour));
  const disponibilite = lire('disponibilité de l’an dernier', () => periodes.disponibiliteN1());
  const rythme = lire('rythme d’appels', () => periodes.rythme(jour));
  const seuils = lire('seuils', lireSeuils);

  async function leConstat(a: Avancement) {
    const [c, lus] = await Promise.all([constat, jours]);
    const restants = (lus ?? []).filter((j) => j.ouvre && j.etat === 'a_venir').map((j) => j.jour);
    const phrase = c === null ? null : phrasePeriode(c, undefined, { joursRestants: restants, feries: a.feries.map((f) => f.jour), total });
    const retard = fraicheur !== null && (enCours || c?.code === 'donnees_en_retard') ? phraseRetard(fraicheur, aujourdhui) : null;
    return <ConstatEcran code={c?.code} phrase={phrase} retard={retard} action="/semaine" jour={demande} />;
  }

  async function ecarts(pour: Pour) {
    const [avant, n1, dispo] = await Promise.all([precedente, anDernier, disponibilite]);
    return (
      <>
        <Chiffre nom="Face à la semaine précédente" court="Semaine précédente">
          <Ecart comparaison={avant} pour={pour} /> {montantAlors(alors(avant, pour))}
        </Chiffre>
        <Chiffre nom="Face à l’an dernier" court="An dernier">
          <Ecart comparaison={n1} aPartirDu={dispo?.semaines_a_partir_du} pour={pour} /> {montantAlors(alors(n1, pour))}
        </Chiffre>
      </>
    );
  }

  async function carteEquipe(a: Avancement) {
    return (
      <CarteCa a={a} periode="semaine" titreTelephone="CA de la semaine" statut={equipe?.statut ?? null} finie={finie}>
        {await ecarts('equipe')}
      </CarteCa>
    );
  }

  async function carteTotal() {
    const t = await totalLu;
    return t === null ? (
      <CarteNonLue id="t-total" titre={CA_TOTAL} classe="carte-equipe" />
    ) : (
      <CarteCa a={t} pour="total" moisSansObjectif={t.moisSansObjectif} periode="semaine" titreTelephone={CA_TOTAL} statut={t.statut} finie={finie}>
        {await ecarts('total')}
      </CarteCa>
    );
  }

  const carteJours = async () => <JourParJour jours={await jours} caWeekEnd={equipe?.caWeekEnd ?? null} />;

  async function tableauPersonnes(a: Avancement, lignes: LignePeriode[]) {
    const [avant, n1, dispo, lus] = await Promise.all([precedente, anDernier, disponibilite, jours]);
    const terminesNommes = (lus ?? []).filter((j) => j.ouvre && j.etat === 'termine').map((j) => j.jour);
    return (
      <Personnes
        lignes={lignes}
        periode="semaine"
        debut={a.debut}
        finie={finie}
        titre="CA de la semaine, par commercial"
        explication={`Objectif personnel du mois ramené à ${duree}.${finie ? '' : ' Trait noir : repère des jours terminés.'}`}
        comparaisons={[
          { titre: 'Semaine précédente', court: 'Sem. préc.', comparaison: avant },
          { titre: 'An dernier', court: 'An dernier', comparaison: n1, aPartirDu: dispo?.semaines_a_partir_du },
        ]}
        joursEcoules={a.joursOuvresEcoules}
        notes={
          <>
            {(avant === null || n1 === null) && <p role="alert">Comparaisons non lues : la base n’a pas répondu.</p>}
            {avant?.disponible && (
              <p>
                Les comparaisons portent sur le même nombre de jours ouvrés terminés{terminesNommes.length > 0 && ` : ${nommerJours(terminesNommes)}`}. Le CA du week-end est compté dans sa semaine.
              </p>
            )}
          </>
        }
        calcul={
          <>
            <p>Comparaisons sans la journée en cours ni le week-end.</p>
            {n1?.motif === 'reference_non_couverte' && dispo !== null && <p>{raisonN1(dispo, 'semaine')}</p>}
          </>
        }
      />
    );
  }

  async function carteRythme() {
    return <RythmeAppels lignes={await rythme} seuils={await seuils} arretes={appels === null ? null : quand(appels.derniereMiseAJour)} />;
  }

  async function detailComparaisons() {
    const [avant, n1] = await Promise.all([precedente, anDernier]);
    if (avant === null || n1 === null || avant.k === 0) return null;
    return (
              <details className="carte discret">
        <summary>Détail des comparaisons, en euros</summary>
        <TableauComparaison id="detail-precedente" comparaison={avant} />
        <TableauComparaison id="detail-an-dernier" comparaison={n1} />
      </details>
    );
  }

  return (
    <>
      <EnTete actif="semaine" />
      <main id="contenu" className="aujourdhui">
        {tete}
        {!enCours && navigation}
        <Suspense fallback={<ConstatAttente />}>
          {leConstat(a)}
        </Suspense>
        {anomalies !== null && <AnomaliesCommerciaux anomalies={anomalies} />}
        <div className="cartes">
          <Suspense fallback={<CarteAttente classe="carte-equipe" />}>
            {carteEquipe(a)}
          </Suspense>
          <Suspense fallback={<CarteAttente classe="carte-equipe" />}>
            {carteTotal()}
          </Suspense>
        </div>
        <div className="cartes">
          <Suspense fallback={<CarteAttente />}>
            {carteJours()}
          </Suspense>
        </div>
        <Suspense fallback={<TableauAttente titre="CA de la semaine, par commercial" />}>
          {tableauPersonnes(a, lignes)}
        </Suspense>
        <Freelances lignes={lignes} />
        <Suspense fallback={<TableauAttente titre="Rythme d’appels" />}>
          {carteRythme()}
        </Suspense>
        <Suspense fallback={null}>
          {detailComparaisons()}
        </Suspense>
        <Repli classe="carte discret" titre="Appels du week-end et des jours fériés" lire={lireAppelsHorsJoursOuvres.bind(null, jour)} />
        <PiedPeriode lignes={lignes} total="Total de la semaine" />
        {enCours && (
          <details className="carte discret">
            <summary>Voir une autre semaine</summary>
            {navigation}
          </details>
        )}
      </main>
    </>
  );
}
