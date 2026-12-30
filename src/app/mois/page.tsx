import { Suspense } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { titreMois } from '@/app/_aujourdhui/cartes';
import { CarteAttente, TableauAttente } from '@/app/_composants/attentes';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { CarteNonLue, caToutesVentes, Chiffre, Ecart, ligneDe, type Pour, Selon } from '@/app/_composants/chiffres';
import { TableauComparaison } from '@/app/_composants/comparaisons';
import { ConstatAttente, ConstatEcran } from '@/app/_composants/constat';
import { Courbe } from '@/app/_composants/courbe';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { CarteCa } from '@/app/_periodes/equipe';
import { Freelances, Personnes } from '@/app/_periodes/personnes';
import { PiedPeriode } from '@/app/_periodes/pied';
import { exigerAcces } from '@/lib/acces/garde';
import type { Avancement } from '@/lib/aujourdhui/lecteur';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { jourDemande, type Comparaison } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { CA_TOTAL, phraseRetard } from '@/lib/constats/phrases';
import { noteSaisonnalite, phrasePeriode, raisonFausse, raisonN1 } from '@/lib/constats/phrases-periodes';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterPct } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import type { JourMois, LignePeriode } from '@/lib/periodes/lecteur';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('écran mois');

const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const nomMois = (jour: string) => MOIS_ANNEE.format(new Date(`${jour}T12:00:00Z`));

const MOIS_COURT = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'short', year: 'numeric' });
const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const de = (mois: string) => `${/^[ao]/.test(mois) ? 'd’' : 'de '}${mois}`;

/** Une comparaison à date équivalente (C15) : écart, montant d'alors, ou pourquoi elle manque. */
function Face({ comparaison: c, pour, sinon, aPartirDu, raison = null, precision = '', grand = false }: { comparaison: Comparaison | null; pour: Pour; sinon: string; aPartirDu?: string | null; raison?: string | null; precision?: string; grand?: boolean }) {
  const reference = c?.disponible ? (ligneDe(c, pour)?.caReference ?? null) : null;
  return (
    <div className={grand ? 'face face-grande' : 'face'}>
      <dt>
        Face à {c?.refDebut ? nomMois(c.refDebut) : sinon}
        {precision}
      </dt>
      <dd>
        <Ecart comparaison={c} aPartirDu={aPartirDu} pour={pour} />{' '}
        {c !== null && reference !== null && (
          <small>
            {formaterEuros(reference)} après {accorder(c.kReference, 'jour ouvré', 'jours ouvrés')}
          </small>
        )}
        {raison !== null && <small className="raison-fausse">{raison}</small>}
      </dd>
    </div>
  );
}

const jourDuMois = (jour: string) => String(Number(jour.slice(8)));

/** CA par jour ouvré (C36) : le rythme de l'objectif et les jours qui décrochent, choisis par la base. */
function CourbeJours({ jours, mois, annee, caWeekEnd, weekEndTotal, enCours }: { jours: JourMois[] | null; mois: string; annee: number; caWeekEnd: string | null; weekEndTotal: string | null; enCours: boolean }) {
  const titre = { id: 't-courbe', texte: 'CA par jour ouvré' };
  const ouvres = (jours ?? []).filter((j) => j.ouvre);
  const decroches = ouvres.filter((j) => j.decroche);
  // Le rythme change avec les jours fériés de la semaine : le montant n'est écrit que s'il vaut pour tout le mois.
  const rythmes = new Set(ouvres.map((j) => j.rythme).filter((r) => r !== null));
  const rythme = rythmes.size === 1 ? `Rythme de l’objectif : ${formaterEurosRonds([...rythmes][0]!)} par jour` : 'Rythme de l’objectif, par jour';
  const weekEnds = (jours ?? []).filter((j) => j.weekEnd && j.caEquipe !== null && Number(j.caEquipe) !== 0);
  const horsCourbe = (jours ?? []).filter((j) => !j.ouvre && !j.weekEnd && j.caEquipe !== null && Number(j.caEquipe) !== 0);
  const feriesTotal = (jours ?? []).filter((j) => !j.ouvre && !j.weekEnd && j.caTotal !== null && Number(j.caTotal) !== 0);
  return (
    <section className="carte" aria-labelledby="t-courbe">
      {jours === null ? (
        <>
          <h2 id={titre.id}>{titre.texte}</h2>
          <p role="alert">Courbe non lue : la base n’a pas répondu.</p>
        </>
      ) : (
        <>
          <Courbe
            titre={titre}
            echelle="jours"
            nom={`CA de l’équipe et CA total par jour ouvré, ${mois}`}
            points={ouvres.map((j, i) => ({
              cle: j.jour,
              libelle: `${formaterJour(j.jour)}${j.etat === 'en_cours' ? ' (en cours)' : ''}`,
              axe: jourDuMois(j.jour),
              axeTelephone: i % 4 === 0 ? jourDuMois(j.jour) : null,
              fort: j.etat === 'en_cours',
              siVide: j.etat === 'a_venir' ? 'à venir' : 'non disponible',
            }))}
            serie={{ nom: `Équipe, ${mois}`, valeurs: ouvres.map((j) => j.caEquipe) }}
            reference={{ nom: `Équipe, ${mois}`.replace(String(annee), String(annee - 1)), valeurs: ouvres.map((j) => j.caN1) }}
            repere={{ nom: 'Rythme de l’objectif', valeurs: ouvres.map((j) => j.rythme) }}
            marques={new Set(decroches.map((j) => j.jour))}
            legendeMarque="Jour qui décroche"
            repereEcrit={rythme}
            total={{
              serie: { nom: `CA total, ${mois}`, valeurs: ouvres.map((j) => j.caTotal) },
              reference: { nom: `CA total, ${mois}`.replace(String(annee), String(annee - 1)), valeurs: ouvres.map((j) => j.caN1Total) },
              repere: { nom: 'Rythme de l’objectif total', valeurs: ouvres.map((j) => j.rythmeTotal) },
            }}
            avecPoints
          />
          <div className="sous-courbe">
            {caWeekEnd !== null && (
              <p>
                Ventes du week-end, hors courbe : {formaterEuros(caWeekEnd)}
                {weekEnds.length > 0 && ` (${weekEnds.map((j) => formaterJour(j.jour)).join(', ')})`}. Elles sont comptées dans le total du mois.{weekEndTotal !== null && ` CA total du week-end : ${formaterEuros(weekEndTotal)}.`}
              </p>
            )}
            {horsCourbe.length > 0 && <p>Ventes des jours fériés, hors courbe : {horsCourbe.map((j) => `${formaterJour(j.jour)} (${formaterEuros(j.caEquipe!)})`).join(', ')}.</p>}
            {feriesTotal.length > 0 && <p>CA total des jours fériés, hors courbe : {feriesTotal.map((j) => `${formaterJour(j.jour)} (${formaterEuros(j.caTotal!)})`).join(', ')}.</p>}
            <Calcul>
              <p>
                Un jour décroche quand il finit nettement sous le rythme de l’objectif : l’objectif de la semaine partagé entre ses jours ouvrés. Seul le CA de l’équipe est jugé ainsi. Le seuil se change dans la page Réglages.
                {enCours && ' La journée en cours est partielle, elle n’est jamais signalée.'}
              </p>
              {decroches.length > 0 && (
                <p>
                  {decroches.length === 1 ? 'Jour qui décroche : ' : `${decroches.length} jours qui décrochent : `}
                  {decroches.map((j) => `${formaterJour(j.jour)} (${formaterEuros(j.caEquipe!)})`).join(', ')}.
                </p>
              )}
            </Calcul>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Mois en cours (lot 9.2b, maquette) : le constat, l'équipe, les comparaisons à date équivalente, le CA par
 * jour ouvré, puis par personne. « ?jour= » montre le mois de ce jour. Aucun calcul : chaque
 * chiffre vient de la base (C12 à C15, C35 à C41).
 */
export default async function Mois({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const ca = creerLecteurSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const periodes = creerLecteurPeriodesSupabase();
  const aujourdhui = jourParis(new Date());
  const demande = jourDemande((await searchParams).jour);
  const jour = demande ?? aujourdhui;

  const [a, lignes, fraicheur, anomalies] = await Promise.all([
    lire('équipe', () => ecran.avancement('mois', jour)),
    lire('par personne', () => periodes.parPersonne('mois', jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    lire('anomalies', () => ca.anomalies()),
  ]);
  if (a === null || lignes === null) {
    return (
      <>
        <EnTete actif="mois" />
        <main id="contenu" className="aujourdhui">
          <TetePage titre={demande === null ? titreEcran('mois') : 'Mois choisi'} precision={null} fraicheur={fraicheur} horsLigne />
          <CarteErreur action="/mois" jour={demande} />
        </main>
      </>
    );
  }
  const enCours = a.debut <= aujourdhui && aujourdhui <= a.fin;
  const finie = a.fin < aujourdhui;
  const mois = nomMois(a.debut);
  const equipe = lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total') ?? null;
  const lignesDuMois = lignes;
  const total = caToutesVentes(lignes);
  const weekEndTotal = lignes.find((l) => l.bloc === 'total' && l.ligne === 'total')?.caWeekEnd ?? null;
  const repere = lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'commercial' && l.reperePct !== null)?.reperePct ?? null;
  const navigation = (
    <NavigationPeriode
      chemin="/mois"
      jourChoisi={a.debut}
      precedent={{ jour: decalerJour(a.debut, -1), libelle: 'Mois précédent' }}
      suivant={{ jour: decalerJour(a.fin, 1), libelle: 'Mois suivant' }}
      libelleChoix="Mois contenant le"
    />
  );
  const duree = accorder(a.joursOuvres, 'jour ouvré', 'jours ouvrés');
  const tete = (
    <TetePage
      titre={enCours ? titreEcran('mois') : `CA ${de(mois)}`}
      precision={enCours ? `${mois}, ${accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur ${a.joursOuvres}, aujourd’hui compris` : duree}
      precisionTelephone={enCours ? `${mois}, ${accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur ${a.joursOuvres}` : undefined}
      fraicheur={fraicheur}
    />
  );

  if (a.debut > aujourdhui) {
    return (
      <>
        <EnTete actif="mois" />
        <main id="contenu" className="aujourdhui">
          {tete}
          {navigation}
          <section className="carte pas-commencee">
            <h2>Ce mois n’a pas commencé.</h2>
            <p>Ses chiffres arriveront à partir du {formaterJour(a.debut)}.</p>
          </section>
        </main>
      </>
    );
  }

  // Ordre des lectures : le haut de la page d'abord (src/lib/lectures-gardees.ts).
  const constat = lire('constat', () => periodes.constat('mois', jour));
  const precedentLu = lire('mois précédent', () => ca.comparaison('mois_precedent', jour));
  const anDernierLu = lire('an dernier', () => ca.comparaison('mois_n1', jour));
  const disponibiliteLue = lire('disponibilité de l’an dernier', () => periodes.disponibiliteN1());
  const totalLu = lire('CA total', () => ecran.avancementTotal('mois', jour));
  const jours = lire('courbe', () => periodes.joursMois(jour));

  async function leConstat() {
    const [c, precedent] = await Promise.all([constat, precedentLu]);
    const ecartPrecedent = precedent?.disponible ? (ligneDe(precedent, 'equipe')?.ecartPct ?? null) : null;
    const phrase = c === null ? null : phrasePeriode(c, undefined, { precedent: precedent?.refDebut && ecartPrecedent !== null ? { debut: precedent.refDebut, ecartPct: ecartPrecedent, ecartTotalPct: ligneDe(precedent, 'total')?.ecartPct } : null, total });
    const retard = fraicheur !== null && (enCours || c?.code === 'donnees_en_retard') ? phraseRetard(fraicheur, aujourdhui) : null;
    return <ConstatEcran code={c?.code} phrase={phrase} retard={retard} action="/mois" jour={demande} />;
  }

  /** Ventes et panier moyen, et sur téléphone les deux écarts une fois l'an dernier disponible. */
  async function chiffres(pour: Pour) {
    const [precedent, anDernier] = await Promise.all([precedentLu, anDernierLu]);
    const l = lignesDuMois.find((x) => x.bloc === pour && x.ligne === 'total') ?? null;
    return (
      <>
        <Chiffre nom="Nombre de ventes">{l?.nbVentes ?? 'non lu'}</Chiffre>
        <Chiffre nom="Panier moyen">{l?.panierMoyen ? <Selon ordinateur={formaterEuros(l.panierMoyen)} telephone={formaterEurosRonds(l.panierMoyen)} /> : <span className="attente">Pas de vente</span>}</Chiffre>
        {(anDernier?.disponible ?? false) &&
          [anDernier, precedent].map((c) => (
            <Chiffre key={c?.refDebut ?? 'absente'} nom={c?.refDebut ? majuscule(nomMois(c.refDebut)) : 'Mois précédent'} classe="hors-ordinateur">
              <Ecart comparaison={c} pour={pour} />
            </Chiffre>
          ))}
      </>
    );
  }

  async function carteEquipe(a: Avancement) {
    return (
      <CarteCa a={a} periode="mois" titreTelephone={`CA ${de(MOIS.format(new Date(`${a.debut}T12:00:00Z`)))}`} statut={equipe?.statut ?? null} finie={finie}>
        {await chiffres('equipe')}
      </CarteCa>
    );
  }

  async function carteTotal() {
    const t = await totalLu;
    return t === null ? (
      <CarteNonLue id="t-total" titre={CA_TOTAL} classe="carte-equipe" />
    ) : (
      <CarteCa a={t} pour="total" moisSansObjectif={t.moisSansObjectif} periode="mois" titreTelephone={CA_TOTAL} statut={t.statut} finie={finie}>
        {await chiffres('total')}
      </CarteCa>
    );
  }

  async function carteComparaisons(a: Avancement, pour: Pour) {
    const [precedent, anDernier, disponibilite] = await Promise.all([precedentLu, anDernierLu, disponibiliteLue]);
    const n1 = anDernier?.disponible ?? false;
    const saison = noteSaisonnalite(a.debut, n1);
    const id = pour === 'equipe' ? 't-comparaisons' : 't-comparaisons-total';
    // Téléphone, une fois l'an dernier disponible : les deux écarts sont déjà dans la carte du CA.
    return (
      <section className={n1 ? 'carte carte-comparaisons hors-telephone' : 'carte carte-comparaisons'} aria-labelledby={id}>
        <h2 id={id}>{pour === 'equipe' ? 'Comparaisons à date équivalente' : 'CA total, comparaisons à date équivalente'}</h2>
        <dl>
          {n1 && <Face comparaison={anDernier} pour={pour} sinon="l’an dernier" precision={saison === null ? '' : ', la plus parlante en ce moment'} grand />}
          <Face comparaison={precedent} pour={pour} sinon="au mois précédent" grand={!n1} />
          {!n1 && <Face comparaison={anDernier} pour={pour} sinon="l’an dernier" aPartirDu={disponibilite?.mois_a_partir_du} raison={anDernier?.motif === 'reference_non_couverte' && disponibilite !== null ? raisonFausse(disponibilite) : null} />}
        </dl>
        {pour === 'equipe' && saison !== null && <p className="note saison">{saison}</p>}
      </section>
    );
  }

  const laCourbe = async (annee: number) => <CourbeJours jours={await jours} mois={mois} annee={annee} caWeekEnd={equipe?.caWeekEnd ?? null} weekEndTotal={weekEndTotal} enCours={enCours} />;

  async function tableauPersonnes(a: Avancement, lignes: LignePeriode[]) {
    const [precedent, anDernier, disponibilite] = await Promise.all([precedentLu, anDernierLu, disponibiliteLue]);
    const n1 = anDernier?.disponible ?? false;
    return (
      <Personnes
        lignes={lignes}
        periode="mois"
        debut={a.debut}
        finie={finie}
        titre={`${titreMois(a.debut)}, par commercial`}
        explication={finie || repere === null ? 'Objectif personnel du mois.' : `Trait noir : repère des jours terminés, soit ${formaterPct(repere)}.`}
        comparaisons={[
          { titre: n1 && anDernier?.refDebut ? majuscule(nomMois(anDernier.refDebut)) : 'An dernier', court: n1 && anDernier?.refDebut ? majuscule(MOIS_COURT.format(new Date(`${anDernier.refDebut}T12:00:00Z`))) : 'An dernier', comparaison: anDernier, aPartirDu: disponibilite?.mois_a_partir_du },
          { titre: precedent?.refDebut ? majuscule(MOIS.format(new Date(`${precedent.refDebut}T12:00:00Z`))) : 'Mois précédent', court: 'Mois préc.', comparaison: precedent },
        ]}
        joursEcoules={a.joursOuvresEcoules}
        notes={(precedent === null || anDernier === null) && <p role="alert">Comparaisons non lues : la base n’a pas répondu.</p>}
        calcul={
          <>
            <p>Comparaisons sur le même nombre de jours ouvrés terminés, sans la journée en cours ni le week-end.</p>
            {anDernier?.motif === 'reference_non_couverte' && disponibilite !== null && <p>{raisonN1(disponibilite, 'mois')}</p>}
          </>
        }
      />
    );
  }

  async function detailComparaisons() {
    const [precedent, anDernier] = await Promise.all([precedentLu, anDernierLu]);
    if (precedent === null || anDernier === null || precedent.k === 0) return null;
    return (
      <details className="carte discret">
        <summary>Détail des comparaisons, en euros</summary>
        <TableauComparaison id="detail-an-dernier" comparaison={anDernier} />
        <TableauComparaison id="detail-precedent" comparaison={precedent} />
      </details>
    );
  }

  return (
    <>
      <EnTete actif="mois" />
      <main id="contenu" className="aujourdhui">
        {tete}
        {!enCours && navigation}
        <Suspense fallback={<ConstatAttente />}>
          {leConstat()}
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
          <Suspense fallback={<CarteAttente classe="carte-comparaisons" />}>
            {carteComparaisons(a, 'equipe')}
          </Suspense>
          <Suspense fallback={<CarteAttente classe="carte-comparaisons" />}>
            {carteComparaisons(a, 'total')}
          </Suspense>
        </div>
        <Suspense fallback={<TableauAttente titre="CA par jour ouvré" />}>
          {laCourbe(Number(a.debut.slice(0, 4)))}
        </Suspense>
        <Suspense fallback={<TableauAttente titre={`${titreMois(a.debut)}, par commercial`} />}>
          {tableauPersonnes(a, lignes)}
        </Suspense>
        <Freelances lignes={lignes} />
        <Suspense fallback={null}>
          {detailComparaisons()}
        </Suspense>
        <PiedPeriode lignes={lignes} total="Total du mois" />
        {enCours && (
          <details className="carte discret">
            <summary>Voir un autre mois</summary>
            {navigation}
          </details>
        )}
      </main>
    </>
  );
}
