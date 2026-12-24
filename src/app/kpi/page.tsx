import Link from 'next/link';
import { Suspense } from 'react';

import { CarteErreur, type Champs } from '@/app/_composants/carte-erreur';
import { ConstatEcran } from '@/app/_composants/constat';
import { Icone } from '@/app/_composants/icones';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { Decroche, DecrocheAttente } from '@/app/_vue-detaillee/decroche';
import { ClientsAReinscrire, ClientsAttente, Relances, RelancesAttente } from '@/app/_vue-detaillee/listes';
import { ChoixPeriode } from '@/app/_vue-detaillee/periode';
import { Appels, Clients, OrigineCa, QuestionAttente, Signature, TITRES } from '@/app/_vue-detaillee/questions';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { phraseRetard, type LigneConstat, type Phrase } from '@/lib/constats/phrases';
import { phraseVueDetaillee } from '@/lib/constats/phrases-vue-detaillee';
import { formaterJour, formaterReglage } from '@/lib/format/affichage';
import { creerFileLectures } from '@/lib/kpi/file-lectures';
import { creerLecteurKpiSupabase } from '@/lib/kpi/lecteur-kpi-supabase';
import { lirePeriode, type DemandePeriode, type PeriodeChoisie } from '@/lib/kpi/periode';
import { creerLire } from '@/lib/lecture';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('vue détaillée');

/** Lectures lourdes en même temps (src/lib/kpi/file-lectures.ts). */
const LOURDES_ENSEMBLE = 2;

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });

/** Saisie de l'adresse, rendue au formulaire quand la période est refusée. */
const texteSaisi = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
const champs = (p: PeriodeChoisie): Champs => (p.demande.du === null ? { periode: p.cle } : { periode: p.cle, du: p.demande.du, au: p.demande.jour });

async function ConstatVue({ lecture, retard, champs: c }: { lecture: Promise<LigneConstat | null>; retard: Phrase | null; champs: Champs }) {
  const constat = await lecture;
  return <ConstatEcran code={constat?.code} phrase={constat === null ? null : phraseVueDetaillee(constat)} retard={retard} action="/kpi" champs={c} />;
}

function ConstatAttente() {
  return (
    <div>
      <p className="lecture" role="status">
        Lecture du constat en cours
      </p>
      <div className="squelette squelette-phrase" aria-hidden="true" />
    </div>
  );
}

/** État « vide » de la maquette : une période sans aucun jour ouvré, ni appel, ni vente, ni devis. */
function PeriodeVide({ raison }: { raison: string }) {
  return (
    <section className="carte periode-vide" aria-labelledby="t-vide">
      <span className="rond" aria-hidden="true">
        <Icone nom="analyse" taille={26} />
      </span>
      <h2 id="t-vide">Aucune donnée sur cette période.</h2>
      <p>{raison} : ni appel, ni vente, ni devis. Choisissez une période qui contient au moins un jour ouvré.</p>
      <Link href="/kpi?periode=90_jours" className="bouton bouton-fort">
        Revenir à 90 jours
      </Link>
    </section>
  );
}

/**
 * Vue détaillée (lot 9.3.1b, maquette Analyse) : le constat, où ça décroche, quatre questions, puis les
 * devis à relancer et les clients à réinscrire. Aucun calcul : chaque chiffre vient de la base (C16, C17,
 * C22, C23, C26, C43 à C48). Chaque partie s'affiche dès qu'elle est lue, sans retenir les autres.
 */
export default async function VueDetaillee({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const parametres = await searchParams;
  const aujourdhui = jourParis(new Date());
  const kpi = creerLecteurKpiSupabase();
  const pilotage = creerLecteurPilotageSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();

  const [historique, fraicheur] = await Promise.all([lire('historique disponible', () => kpi.historique()), lire('fraîcheur', () => ecran.fraicheur())]);
  const lecture = lirePeriode(parametres, aujourdhui, historique);
  const choisie = lecture.ok ? lecture.periode : null;
  if (historique === null && fraicheur === null) {
    const saisie = { periode: texteSaisi(parametres.periode), du: texteSaisi(parametres.du), au: texteSaisi(parametres.au) };
    return (
      <>
        <EnTete actif="kpi" />
        <main id="contenu" className="aujourdhui">
          <TetePage titre={titreEcran('kpi')} precision={null} fraicheur={null} horsLigne />
          <CarteErreur action="/kpi" jour={null} champs={Object.fromEntries(Object.entries(saisie).filter(([, v]) => v !== ''))} />
        </main>
      </>
    );
  }

  const file = creerFileLectures(LOURDES_ENSEMBLE);
  const lourde = <T,>(quoi: string, f: () => Promise<T>) => lire(quoi, () => file(f));
  const bornes = choisie === null ? null : await lire('bornes', () => kpi.bornes(choisie.demande));

  /** Pourquoi la période est vide, ou null dès qu'il y a un jour ouvré, un appel, une vente ou un devis (ou un doute). */
  async function periodeVide(d: DemandePeriode, { debut, fin }: { debut: string; fin: string }): Promise<string | null> {
    if ((await lire('jours ouvrés', () => kpi.nbJoursOuvres(debut, fin))) !== 0) return null;
    const [ventes, appels, devis, semaine] = await Promise.all([
      lire('CA', () => kpi.caParLigne(debut, fin, aujourdhui)),
      lire('appels', () => kpi.appelsPeriode(debut, fin)),
      lire('signature', () => pilotage.signature(d.periode, d.jour, null, d.du)),
      debut === fin ? lire('jour férié', () => creerLecteurPeriodesSupabase().joursSemaine(debut)) : null,
    ]);
    if (ventes === null || appels === null || devis === null) return null;
    if (ventes.some((l) => l.nbTransactions > 0) || appels.some((l) => l.nbAppels > 0) || devis.some((l) => l.nbCrees > 0)) return null;
    if (debut !== fin) return 'Aucun jour ouvré sur cette période';
    const jour = formaterJour(debut);
    return `${jour.charAt(0).toUpperCase()}${jour.slice(1)} ${semaine?.find((j) => j.jour === debut)?.ferie ? 'était férié' : 'n’était pas un jour ouvré'}`;
  }

  const vide = choisie === null || bornes === null ? null : await periodeVide(choisie.demande, bornes);
  const enTete = (
    <>
      <TetePage titre={titreEcran('kpi')} precision={bornes === null ? null : `du ${formaterJour(bornes.debut)} au ${formaterJour(bornes.fin)}`} fraicheur={fraicheur} fraicheurTelephone={false} />
      <ChoixPeriode
        cle={choisie?.cle ?? 'personnalisee'}
        du={bornes?.debut ?? texteSaisi(parametres.du)}
        au={bornes === null ? texteSaisi(parametres.au) : bornes.fin > aujourdhui ? aujourdhui : bornes.fin}
        aujourdhui={aujourdhui}
        historique={historique}
        message={lecture.ok ? null : lecture.message}
      />
    </>
  );
  if (vide !== null) {
    return (
      <>
        <EnTete actif="kpi" />
        <main id="contenu" className="aujourdhui">
          {enTete}
          <PeriodeVide raison={vide} />
        </main>
      </>
    );
  }
  const clients = lire('clients à réinscrire', () => pilotage.clientsAReinscrire());

  function surPeriode(p: PeriodeChoisie) {
    const d: DemandePeriode = p.demande;
    // L'ordre compte : la file sert d'abord ce qui est en haut de la page.
    const decroche = lourde('où ça décroche', () => kpi.ouCaDecroche(d));
    const constat = lourde('constat', () => kpi.constat(d));
    const conversion = lourde('conversion', () => kpi.conversion(d));
    const decroches = conversion.then(async (c) => {
      const dernier = c?.disponible ? c.periode.dernierJourMur : null;
      const lignes = dernier === null ? null : await lire('appels décrochés', () => kpi.appelsPeriode(c!.periode.debut, dernier));
      return lignes?.find((l) => l.bloc === 'equipe')?.nbDecroches ?? null;
    });
    const avant = constat.then((c) => {
      const [du, jour] = [c?.valeurs.debut_avant, c?.valeurs.fin_avant];
      return typeof du === 'string' && typeof jour === 'string' ? lourde('conversion de la période précédente', () => kpi.conversion({ periode: 'personnalisee', jour, du })) : null;
    });
    const annee = clients.then((c) => (c?.disponible ? c.anneeReference : null));
    const reglage = async (quoi: string, cle: string, f: () => Promise<{ cle: string; valeur: string }[]>) => {
      const v = (await lire(quoi, f))?.find((r) => r.cle === cle)?.valeur;
      return v === undefined ? null : formaterReglage(v);
    };
    const joursSansAppel = reglage('délai sans appel', 'seuil_clients_non_appeles_jours', () => kpi.reglages());
    const delaiDevis = reglage('délai des devis', 'seuil_devis_jours', () => pilotage.reglages());
    const aTraiter = lire('devis à relancer', () => ecran.aTraiter());
    const anciennete = lire('devis par ancienneté', () => kpi.devisParAnciennete());
    const signature = lire('signature', () => pilotage.signature(d.periode, d.jour, null, d.du));
    const attente = lire('devis en attente', () => pilotage.devisEnAttente());
    const devis = lire('liste des devis', () => pilotage.listeDevisEnAttente());
    const types = lire('types de client', () => kpi.clientsParType(d));
    const taux = lire('désinscriptions', () => kpi.tauxDesinscription(d));
    const ca = bornes === null ? Promise.resolve(null) : lire('CA', () => kpi.caParLigne(bornes.debut, bornes.fin, aujourdhui));
    const specialites = lire('spécialités', () => kpi.parts('specialite', d));
    const formats = lire('formats', () => kpi.parts('format', d));
    return (
      <>
        <Suspense fallback={<ConstatAttente />}>
          <ConstatVue lecture={constat} retard={fraicheur === null ? null : phraseRetard(fraicheur, aujourdhui)} champs={champs(p)} />
        </Suspense>
        <Suspense fallback={<DecrocheAttente />}>
          <Decroche lecture={decroche} mois={MOIS.format(new Date(`${d.jour}T12:00:00Z`))} annee={annee} joursSansAppel={joursSansAppel} />
        </Suspense>
        <div className="questions">
          <Suspense fallback={<QuestionAttente id="t-appels" titre={TITRES['t-appels']} />}>
            <Appels lecture={conversion} decroches={decroches} avant={avant} cle={p.cle} />
          </Suspense>
          <Suspense fallback={<QuestionAttente id="t-signature" titre={TITRES['t-signature']} />}>
            <Signature signature={signature} attente={attente} anciennete={anciennete} decroche={decroche} />
          </Suspense>
          <Suspense fallback={<QuestionAttente id="t-clients" titre={TITRES['t-clients']} />}>
            <Clients clients={clients} types={types} taux={taux} decroche={decroche} joursSansAppel={joursSansAppel} />
          </Suspense>
          <Suspense fallback={<QuestionAttente id="t-ca" titre={TITRES['t-ca']} />}>
            <OrigineCa ca={ca} specialites={specialites} formats={formats} cle={p.cle} />
          </Suspense>
        </div>
        <Suspense fallback={<RelancesAttente />}>
          <Relances devis={devis} decroche={decroche} anciennete={anciennete} aTraiter={aTraiter} delai={delaiDevis} />
        </Suspense>
      </>
    );
  }
  const contenu = choisie === null ? null : surPeriode(choisie);
  const page = lourde('liste des clients à réinscrire', () => kpi.clientsAReinscrirePage(0));

  return (
    <>
      <EnTete actif="kpi" />
      <main id="contenu" className="aujourdhui">
        {enTete}
        {contenu}
        <Suspense fallback={<ClientsAttente />}>
          <ClientsAReinscrire page={page} clients={clients} />
        </Suspense>
      </main>
    </>
  );
}
