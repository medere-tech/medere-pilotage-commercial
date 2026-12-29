import { Suspense } from 'react';

import { DetailOutils } from '@/app/_aujourdhui/fraicheur';
import { CarteErreur, type Champs } from '@/app/_composants/carte-erreur';
import { ConstatAttente, ConstatEcran } from '@/app/_composants/constat';
import { Courbe, pointsDesSemaines } from '@/app/_composants/courbe';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { CarteDuMois, Detail, DetailAttente, MoisAttente } from '@/app/_fiche/chiffres';
import { ChoixFiche } from '@/app/_fiche/choix';
import { Entretien, EntretienAttente, Etapes, EtapesAttente } from '@/app/_fiche/etapes';
import { ClientsAReinscrire, ClientsAttente, DevisARelancer, DevisAttente } from '@/app/_fiche/listes';
import { NonLu, PeriodeVide } from '@/app/_vue-detaillee/commun';
import { DatesLibres } from '@/app/_vue-detaillee/periode';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import type { SemaineHistorique } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { phraseRetard, type Phrase } from '@/lib/constats/phrases';
import { phraseFiche } from '@/lib/constats/phrases-fiche';
import { formaterJour, formaterReglage } from '@/lib/format/affichage';
import { nomsCourts } from '@/lib/format/noms';
import { creerFileLectures } from '@/lib/kpi/file-lectures';
import type { Fiche, PersonneSuivie, SuiviFiche } from '@/lib/kpi/lecteur-kpi';
import { creerLecteurKpiSupabase } from '@/lib/kpi/lecteur-kpi-supabase';
import { lireNumeroPage, TAILLE_PAGE } from '@/lib/kpi/pagination';
import { lirePeriode, PERIODES, type ClePeriode, type PeriodeChoisie } from '@/lib/kpi/periode';
import { creerLire } from '@/lib/lecture';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('fiche commercial');

/** Une seule lecture lourde à la fois (src/lib/kpi/file-lectures.ts) : deux fiches ouvertes ensemble restent loin des 8 secondes de la base. */
const LOURDES_ENSEMBLE = 1;

const texteSaisi = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
const adresse = (champs: Champs, ancre = '') => `/commerciaux?${new URLSearchParams(champs)}${ancre}`;

async function ConstatFiche({ fiche, qui, cle, retard, champs }: { fiche: Promise<Fiche | null>; qui: string; cle: ClePeriode; retard: Phrase | null; champs: Champs }) {
  const constat = (await fiche)?.constat ?? null;
  return <ConstatEcran code={constat?.code} phrase={constat === null ? null : phraseFiche(constat, qui, cle)} retard={retard} action="/commerciaux" champs={champs} />;
}

/** CA de la personne, semaine par semaine, face à la même semaine de l'an dernier quand elle est connue (C14, C39). */
async function CaParSemaine({ lecture, qui }: { lecture: Promise<SemaineHistorique[] | null>; qui: string }) {
  const semaines = await lecture;
  return (
    <section className="carte" aria-labelledby="t-semaines">
      {semaines === null || semaines.length === 0 ? (
        <>
          <h2 id="t-semaines">CA par semaine sur 12 mois</h2>
          <NonLu quoi="CA par semaine non lu" />
        </>
      ) : (
        <Courbe
          titre={{ id: 't-semaines', texte: 'CA par semaine sur 12 mois', telephone: 'CA par semaine' }}
          echelle="fiche"
          nom={`CA par semaine sur 12 mois : ${qui}`}
          points={pointsDesSemaines(semaines)}
          serie={{ nom: '12 derniers mois', valeurs: semaines.map((s) => s.ca) }}
          reference={{ nom: 'Un an plus tôt', valeurs: semaines.map((s) => s.caN1) }}
        />
      )}
    </section>
  );
}

const SemainesAttente = () => (
  <section className="carte" aria-labelledby="t-semaines">
    <h2 id="t-semaines">CA par semaine sur 12 mois</h2>
    <div className="squelette squelette-question" aria-hidden="true" />
  </section>
);

/**
 * Fiche d'un commercial (maquette Fiche) : une personne, une période, de quoi préparer un point avec elle.
 * Aucun calcul : chaque chiffre vient de la base (C52 à C55 et les règles des autres écrans). La personne, la
 * période et les pages des deux listes sont dans l'adresse.
 */
export default async function Commerciaux({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const parametres = await searchParams;
  const aujourdhui = jourParis(new Date());
  const kpi = creerLecteurKpiSupabase();
  const pilotage = creerLecteurPilotageSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const periodes = creerLecteurPeriodesSupabase();
  const caLecteur = creerLecteurSupabase();

  const [personnes, historique, fraicheur] = await Promise.all([lire('personnes', () => kpi.personnes()), lire('historique disponible', () => kpi.historique()), lire('fraîcheur', () => ecran.fraicheur())]);
  // Sans période dans l'adresse : 90 jours, comme la maquette.
  const lecture = lirePeriode({ ...parametres, periode: parametres.periode ?? '90_jours' }, aujourdhui, historique);
  if (personnes === null || personnes.length === 0) {
    const saisie = { commercial: texteSaisi(parametres.commercial), periode: texteSaisi(parametres.periode), du: texteSaisi(parametres.du), au: texteSaisi(parametres.au) };
    return (
      <>
        <EnTete actif="commerciaux" />
        <main id="contenu" className="aujourdhui">
          <TetePage titre={titreEcran('commerciaux')} precision={null} fraicheur={null} retour="/plus" horsLigne />
          <CarteErreur action="/commerciaux" jour={null} champs={Object.fromEntries(Object.entries(saisie).filter(([, v]) => v !== ''))} />
        </main>
      </>
    );
  }

  const demandee = parametres.commercial === undefined ? personnes[0]! : personnes.find((p) => p.commercialRecordId === parametres.commercial);
  const court = nomsCourts(personnes.map((p) => p.nom));
  const choisie = lecture.ok ? lecture.periode : null;
  const bornes = choisie === null ? null : await lire('bornes', () => kpi.bornes(choisie.demande));
  const cle: ClePeriode = choisie?.cle ?? 'personnalisee';
  const du = bornes?.debut ?? texteSaisi(parametres.du);
  const au = bornes === null ? texteSaisi(parametres.au) : bornes.fin > aujourdhui ? aujourdhui : bornes.fin;
  const champsPeriode: Champs = cle === 'personnalisee' ? { periode: cle, du, au } : { periode: cle };
  const dates = bornes === null ? null : `du ${formaterJour(bornes.debut)} au ${formaterJour(bornes.fin)}`;
  const options = (bloc: 'equipe' | 'freelances') => personnes.filter((p) => (p.bloc === 'equipe') === (bloc === 'equipe')).map((p) => ({ id: p.commercialRecordId, nom: court(p.nom) }));
  const [equipe, freelances] = [options('equipe'), options('freelances')];
  const pastilles = (liste: { id: string; nom: string }[]) => (
    <ul>
      {liste.map((p) => (
        <li key={p.id}>
          <a href={adresse({ commercial: p.id, ...champsPeriode })} aria-current={p.id === demandee?.commercialRecordId ? 'true' : undefined}>
            {p.nom}
          </a>
        </li>
      ))}
    </ul>
  );

  const enTete = (
    <>
      <TetePage
        titre={demandee?.nom ?? titreEcran('commerciaux')}
        precision={dates}
        precisionTelephone={dates === null ? undefined : `${PERIODES.find((p) => p.cle === cle)!.libelle}, ${dates}`}
        fraicheur={fraicheur}
        retour="/plus"
        choix={<ChoixFiche equipe={equipe} freelances={freelances} commercial={demandee?.commercialRecordId ?? null} cle={cle} du={du} au={au} />}
      />
      <nav aria-label="Choisir un commercial" className="choix-vue choix-personne hors-telephone">
        {pastilles(equipe)}
        {freelances.length > 0 && (
          <div>
            <p className="note">Freelances</p>
            {pastilles(freelances)}
          </div>
        )}
      </nav>
      {cle === 'personnalisee' && historique !== null && historique.debutVentes !== null && (
        <DatesLibres action="/commerciaux" champs={demandee ? { commercial: demandee.commercialRecordId } : {}} du={du} au={au} aujourdhui={aujourdhui} historique={historique} debut={historique.debutVentes} />
      )}
      {!lecture.ok && (
        <p className="alerte" role="alert">
          {lecture.message}
        </p>
      )}
    </>
  );
  const page = (contenu: React.ReactNode) => (
    <>
      <EnTete actif="commerciaux" />
      <main id="contenu" className="aujourdhui">
        {enTete}
        {contenu}
      </main>
    </>
  );
  if (!demandee) {
    return page(
      <p className="alerte" role="alert">
        Cette personne n’est pas suivie dans le tableau de bord. Choisissez un nom dans la liste.
      </p>,
    );
  }

  const personne: PersonneSuivie = demandee;
  const id = personne.commercialRecordId;
  const file = creerFileLectures(LOURDES_ENSEMBLE);
  const lourde = <T,>(quoi: string, f: () => Promise<T>) => lire(quoi, () => file(f));
  const champs: Champs = { commercial: id, ...champsPeriode };
  const [pageDevis, pageClients] = [lireNumeroPage(parametres.page_devis), lireNumeroPage(parametres.page)];
  /** Changer de page dans une liste garde l'autre liste où elle est. */
  const versPage = (devis: number, clients: number, ancre: string) => adresse({ ...champs, ...(devis > 1 ? { page_devis: String(devis) } : {}), ...(clients > 1 ? { page: String(clients) } : {}) }, ancre);
  const reglage = async (quoi: string, nom: string, f: () => Promise<{ cle: string; valeur: string }[]>) => {
    const v = (await lire(quoi, f))?.find((r) => r.cle === nom)?.valeur;
    return v === undefined ? null : formaterReglage(v);
  };

  async function surPeriode(p: PeriodeChoisie) {
    const d = p.demande;
    const fiche = lourde('fiche', () => kpi.fiche(id, d));
    const ca = bornes === null ? Promise.resolve(null) : lire('CA', () => kpi.caParLigne(bornes.debut, bornes.fin, aujourdhui));
    // État « vide » : aucun jour ouvré, et rien pour cette personne. Au moindre doute, la fiche s'affiche.
    if (bornes !== null && (await lire('jours ouvrés', () => kpi.nbJoursOuvres(bornes.debut, bornes.fin))) === 0) {
      const [f, lignes] = await Promise.all([fiche, ca]);
      if (f !== null && lignes !== null && f.etapes.every((e) => e.base === 0) && !lignes.some((l) => l.commercialRecordId === id && l.nbTransactions > 0)) {
        return <PeriodeVide raison="Aucun jour ouvré sur cette période" retour={{ pathname: '/commerciaux', query: { commercial: id, periode: '90_jours' } }} />;
      }
    }
    const detail = lourde('détail', () => kpi.ficheDetail(id, d));
    // Le mois en cours est déjà calculé par la fiche ; un mois passé se lit à part.
    const enCours = d.jour.slice(0, 7) === aujourdhui.slice(0, 7);
    const mois = enCours
      ? fiche.then((f) => f?.suivi.mois ?? null)
      : lourde('mois', () => periodes.parPersonne('mois', d.jour)).then((l) => l?.find((x) => x.commercialRecordId === id) ?? null);
    // « Semaine en cours » n'est montrée qu'avec le mois en cours.
    const semaine = enCours ? lire('semaine', () => periodes.parPersonne('semaine', aujourdhui)) : Promise.resolve(null);
    const variable = lire('variable', () => kpi.variableEstime(d.jour));
    const semaines = lourde('CA par semaine', () => caLecteur.historique(null, id));
    return (
      <>
        <Suspense fallback={<ConstatAttente />}>
          <ConstatFiche fiche={fiche} qui={court(personne.nom)} cle={p.cle} retard={fraicheur === null ? null : phraseRetard(fraicheur, aujourdhui)} champs={champs} />
        </Suspense>
        <Suspense fallback={<EtapesAttente cle={p.cle} />}>
          <Etapes fiche={fiche} cle={p.cle} />
        </Suspense>
        <div className="fiche-deux">
          <Suspense fallback={<EntretienAttente />}>
            <Entretien fiche={fiche} />
          </Suspense>
          <Suspense fallback={<MoisAttente />}>
            <CarteDuMois personne={personne} jour={d.jour} aujourdhui={aujourdhui} mois={mois} semaine={semaine} fiche={fiche} variable={variable} />
          </Suspense>
        </div>
        <Suspense fallback={<SemainesAttente />}>
          <CaParSemaine lecture={semaines} qui={court(personne.nom)} />
        </Suspense>
        <div className="fiche-detail">
          <Suspense fallback={<DetailAttente />}>
            <Detail
              personne={personne}
              aujourdhui={aujourdhui}
              cle={p.cle}
              ca={ca}
              fiche={fiche}
              detail={detail}
              joursSansAppel={reglage('délai sans appel', 'seuil_clients_non_appeles_jours', () => kpi.reglages())}
            />
          </Suspense>
          {listeClients(fiche.then((f) => f?.suivi.clients ?? null))}
        </div>
        {listeDevis()}
      </>
    );
  }

  const listeClients = (synthese: Promise<SuiviFiche['clients']>) => (
    <Suspense fallback={<ClientsAttente />}>
      <ClientsAReinscrire
        lecture={lourde('clients à réinscrire', () => kpi.clientsAReinscrirePage(id, (pageClients - 1) * TAILLE_PAGE))}
        synthese={synthese}
        personne={personne}
        page={pageClients}
        adresse={(n) => versPage(pageDevis, n, '#clients')}
      />
    </Suspense>
  );
  const listeDevis = () => (
    <Suspense fallback={<DevisAttente />}>
      <DevisARelancer
        lecture={lire('devis à relancer', () => kpi.devisARelancerPage(id, (pageDevis - 1) * TAILLE_PAGE))}
        delai={reglage('délai des devis', 'seuil_devis_jours', () => pilotage.reglages())}
        page={pageDevis}
        adresse={(n) => versPage(n, pageClients, '#devis')}
      />
    </Suspense>
  );

  /** Sans fiche (période refusée), le total des clients à réinscrire se lit à part. */
  const clientsSeuls = async (): Promise<SuiviFiche['clients']> => {
    const s = await lourde('total des clients à réinscrire', () => pilotage.clientsAReinscrire());
    if (s === null) return null;
    if (!s.disponible) return { disponible: false, anneeReference: null, montantReference: null };
    return { disponible: true, anneeReference: s.anneeReference, montantReference: s.lignes.find((l) => l.commercialRecordId === id)?.montantReference ?? null };
  };
  // Période refusée : le message, et les deux listes, qui décrivent aujourd'hui.
  const contenu = choisie !== null ? (
      await surPeriode(choisie)
    ) : (
      <>
        {listeClients(clientsSeuls())}
        {listeDevis()}
      </>
    );
  const sources = await lire('mises à jour', () => caLecteur.etatCollectes());
  return page(
    <>
      {contenu}
      <details className="carte discret">
        <summary>Détail des mises à jour, outil par outil</summary>
        <DetailOutils sources={sources} />
      </details>
    </>,
  );
}
