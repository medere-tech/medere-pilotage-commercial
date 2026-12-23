import { exigerAcces } from '@/lib/acces/garde';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { AIRTABLE } from '@/lib/airtable/ids';
import type { EtatSource } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { accorder } from '@/lib/format/accords';
import { formaterDecimale, formaterEuros, formaterJour, formaterReglage } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import type {
  ClientsNonAppeles,
  ClientsParType,
  Conversion,
  Dimension,
  LigneDimension,
  LigneJoursSansVente,
  ReglageKpi,
  TauxDesinscription,
  VariableEstime,
} from '@/lib/kpi/lecteur-kpi';
import { creerLecteurKpiSupabase } from '@/lib/kpi/lecteur-kpi-supabase';
import { lirePeriode, PERIODES, type ClePeriode, type DemandePeriode, type Historique } from '@/lib/kpi/periode';
import { afficherValeurReglage } from '@/lib/reglages/affichage';
import { jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

/*
 * Vue détaillée du lot 6 (KPI de priorité 2 et 3) et conversion appel décroché → vente
 * (lot 8, C26). Affichage seul : chaque chiffre vient d'une fonction SQL
 * (src/lib/kpi/lecteur-kpi.ts), y compris l'année des « Clients <N-1> » (lot 8 : aucune
 * année en dur). Aucun nom de professionnel de santé, aucun numéro (ADR-006) : des
 * comptes et des montants par commercial.
 */

const BLOCS: Record<string, string> = {
  equipe: 'Équipe',
  freelances: 'Freelances',
  non_attribue: 'Non attribué',
  non_rattache: 'Non rattaché',
  en_attente: 'En attente',
  total: 'Total',
};

/** « Total équipe », « Total non attribué », « Total général ». */
const libelleTotal = (bloc: string) => (bloc === 'total' ? 'Total général' : `Total ${(BLOCS[bloc] ?? bloc).toLowerCase()}`);
const F = AIRTABLE.tables.transactions.champs.format.options;
/** Nom du champ Airtable du type de client, tel qu'il est dans la source (module d'IDs). */
const CHAMP_TYPE_CLIENT = AIRTABLE.tables.clients.champs.typeClient2026.nom;
/** Code stocké → nom de l'option Airtable (module d'IDs) ; « inconnu » : option que le code ne connaît pas. */
const LIBELLES_FORMAT: Record<string, string> = {
  e_learning: F.eLearning.nom,
  classe_virtuelle: F.classeVirtuelle.nom,
  presentiel: F.presentiel.nom,
  hybride: F.hybride.nom,
  classe_virtuelle_en_double: F.classeVirtuelleEnDouble.nom,
  inconnu: 'format inconnu',
};

function libelle(l: { ligne: string; bloc: string; nom: string | null }): string {
  return l.ligne === 'commercial' ? (l.nom ?? 'Sans nom') : libelleTotal(l.bloc);
}

/** Saisie de l'adresse, rendue au formulaire quand la période est refusée. */
const texteSaisi = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
const classeLigne = (l: { ligne: string }) => (l.ligne === 'total' ? 'ligne-total' : undefined);
const pct = (v: string | null, vide: string) => (v === null ? vide : `${formaterDecimale(v)} %`);

/** Choix de la période : tout est dans l'adresse (liens et formulaire GET), donc retour arrière et partage. */
function ChoixPeriode(props: { cle: ClePeriode; du: string; au: string; aujourdhui: string; historique: Historique | null; message: string | null }) {
  const { cle, du, au, aujourdhui, historique, message } = props;
  const debut = historique?.debutVentes ?? null;
  return (
    <>
      <nav aria-label="Période" className="choix-periode navigation-periode">
        <ul>
          {PERIODES.map((p) => (
            <li key={p.cle}>
              <a href={`/kpi?periode=${p.cle}`} aria-current={p.cle === cle ? 'page' : undefined}>
                {p.libelle}
              </a>
            </li>
          ))}
        </ul>
        {historique !== null && debut !== null && (
          <form action="/kpi" method="get" aria-label="Période personnalisée">
            <input type="hidden" name="periode" value="personnalisee" />
            <label htmlFor="du">Du</label>
            <input id="du" name="du" type="date" required min={debut} max={aujourdhui} defaultValue={du} key={`du-${du}`} />
            <label htmlFor="au">au</label>
            <input id="au" name="au" type="date" required min={debut} max={aujourdhui} defaultValue={au} key={`au-${au}`} />
            <button type="submit">Afficher</button>
          </form>
        )}
      </nav>
      {message !== null && (
        <p className="alerte" role="alert">
          {message}
        </p>
      )}
      {historique !== null && debut !== null ? (
        <p className="note">
          Période personnalisée : dates incluses, heure de Paris, à partir du {formaterJour(debut)} (avant, les ventes ne sont pas complètes),{' '}
          {historique.dureeMaxJours} jours au plus.{' '}
          {historique.debutAppels === null
            ? 'Les appels ne sont pas encore complets : pas de taux de conversion.'
            : `Les appels ne sont complets que depuis le ${formaterJour(historique.debutAppels)} : pas de taux de conversion pour une période qui commence avant.`}
        </p>
      ) : (
        <p className="note">Période personnalisée indisponible pour l’instant : l’historique disponible n’a pas pu être lu.</p>
      )}
    </>
  );
}

/** Mention « Provisoire » (C22) : le taux est toujours affiché, elle dit seulement qu'il peut encore bouger. */
function mentionProvisoire(p: NonNullable<TauxDesinscription['periode']>): string | null {
  if (p.joursRecents === 0) return null;
  const delai = accorder(p.delaiJours, 'jour', 'jours');
  const ventes =
    p.joursRecents === p.jours
      ? `toutes les ventes de la période ont moins de ${delai}`
      : `${accorder(p.joursRecents, 'jour', 'jours')} de ventes sur ${p.jours} ${p.joursRecents > 1 ? 'ont' : 'a'} moins de ${delai}`;
  return `Provisoire : ${ventes}, des désinscriptions peuvent encore arriver.`;
}

function Desinscriptions({ t }: { t: TauxDesinscription }) {
  const p = t.periode;
  const mention = p ? mentionProvisoire(p) : null;
  return (
    <>
      {p && (
        <p className="note">
          Ventes du {formaterJour(p.debut)} au {formaterJour(p.fin)}. {mention && <strong>{mention}</strong>}
        </p>
      )}
      <div className="defilement" role="region" aria-labelledby="t-desinscription" tabIndex={0}>
        <table>
          <caption id="t-desinscription">Taux de désinscription par période de vente{mention && ' (provisoire)'}</caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col" className="nombre">Montant inscrit</th>
              <th scope="col" className="nombre">Montant désinscrit</th>
              <th scope="col" className="nombre">Taux en montant (pilotage)</th>
              <th scope="col" className="nombre">Inscriptions</th>
              <th scope="col" className="nombre">Désinscriptions</th>
              <th scope="col" className="nombre">Taux en nombre</th>
            </tr>
          </thead>
          <tbody>
            {t.lignes.map((l, i) => (
              <tr key={i} className={classeLigne(l)}>
                <th scope="row">{libelle(l)}</th>
                <td className="nombre">{formaterEuros(l.montantInscrit)}</td>
                <td className="nombre">{formaterEuros(l.montantDesinscrit)}</td>
                <td className="nombre">{pct(l.tauxMontantPct, 'pas d’inscrit')}</td>
                <td className="nombre">{l.nbInscriptions}</td>
                <td className="nombre">{l.nbDesinscriptions}</td>
                <td className="nombre">{pct(l.tauxNombrePct, 'pas d’inscrit')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ParDimension({ lignes, dimension }: { lignes: LigneDimension[]; dimension: Dimension }) {
  const nomValeur = (v: string | null) => (v === null ? 'non renseigné' : dimension === 'format' ? (LIBELLES_FORMAT[v] ?? v) : v);
  const id = `t-${dimension}`;
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>CA net par {dimension === 'format' ? 'format' : 'spécialité'}</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col">{dimension === 'format' ? 'Format' : 'Spécialité'}</th>
            <th scope="col" className="nombre">CA net</th>
            <th scope="col" className="nombre">Transactions</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i} className={classeLigne(l)}>
              <th scope="row">{libelle(l)}</th>
              <td>{nomValeur(l.valeur)}</td>
              <td className="nombre">{formaterEuros(l.ca)}</td>
              <td className="nombre">{l.nbTransactions}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ParType({ r }: { r: ClientsParType }) {
  if (!r.disponible) {
    return (
      <div className="alerte" role="status">
        <p>Non disponible : {r.motif}.</p>
      </div>
    );
  }
  return (
    <div className="defilement" role="region" aria-labelledby="t-type" tabIndex={0}>
      <table>
        <caption id="t-type">CA net et clients par type de client</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col">Type de client</th>
            <th scope="col" className="nombre">CA net</th>
            <th scope="col" className="nombre">Clients</th>
            <th scope="col" className="nombre">Transactions</th>
          </tr>
        </thead>
        <tbody>
          {r.lignes.map((l, i) => (
            <tr key={i} className={classeLigne(l)}>
              <th scope="row">{libelle(l)}</th>
              <td>{!l.clientRattache ? 'client non rattaché (devis, client inconnu)' : (l.typeClient ?? 'non renseigné')}</td>
              <td className="nombre">{formaterEuros(l.ca)}</td>
              <td className="nombre">{l.clientRattache ? l.nbClients : '-'}</td>
              <td className="nombre">{l.nbTransactions}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JoursSansVente({ lignes }: { lignes: LigneJoursSansVente[] }) {
  return (
    <div className="defilement" role="region" aria-labelledby="t-sans-vente" tabIndex={0}>
      <table>
        <caption id="t-sans-vente">Jours ouvrés terminés depuis la dernière vente</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col">Bloc</th>
            <th scope="col">Dernière vente</th>
            <th scope="col" className="nombre">Jours ouvrés sans vente</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.commercialRecordId}>
              <th scope="row">{l.nom ?? 'Sans nom'}</th>
              <td>{BLOCS[l.bloc] ?? l.bloc}</td>
              <td>{l.derniereVente === null ? 'aucune dans les 400 derniers jours' : formaterJour(l.derniereVente)}</td>
              <td className="nombre">{l.aucuneVenteFenetre ? `plus de ${l.nbJours}` : l.nbJours}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Variable({ v }: { v: VariableEstime }) {
  const p = v.periode;
  return (
    <>
      {p && (
        <p className="note">
          Estimé : {formaterReglage(p.tauxPct)} % du CA net du {formaterJour(p.debut)} au {formaterJour(p.fin)}. Le CA net du mois peut
          encore baisser (désinscriptions datées après coup).
        </p>
      )}
      <div className="defilement" role="region" aria-labelledby="t-variable" tabIndex={0}>
        <table>
          <caption id="t-variable">Variable estimé, équipe (freelances exclus)</caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col" className="nombre">CA net du mois</th>
              <th scope="col" className="nombre">Variable estimé</th>
            </tr>
          </thead>
          <tbody>
            {v.lignes.map((l, i) => (
              <tr key={i} className={classeLigne(l)}>
                <th scope="row">{l.ligne === 'commercial' ? (l.nom ?? 'Sans nom') : 'Total équipe'}</th>
                <td className="nombre">{formaterEuros(l.caNet)}</td>
                <td className="nombre">{formaterEuros(l.variable)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function NonAppeles({ r }: { r: ClientsNonAppeles }) {
  if (!r.disponible) {
    return (
      <div className="alerte" role="status">
        <p>Non disponible : {r.motif}.</p>
      </div>
    );
  }
  const sourceLimite = r.sourceLimitante === 'aircall' ? 'Aircall' : 'Flunter';
  return (
    <>
      <p className="note">
        Clients {r.anneeReference} sans appel sortant depuis plus de {r.seuilJours} jours (dernier appel avant le {formaterJour(r.depuis)}). Appels connus :
        Aircall {r.aircallDepuis ? `depuis le ${formaterJour(r.aircallDepuis)}` : '(aucun)'}, Flunter{' '}
        {r.flunterDepuis ? `depuis le ${formaterJour(r.flunterDepuis)}` : '(aucun)'}.
      </p>
      {!r.couvertureComplete && (
        <div className="alerte" role="status">
          <p>
            Couverture incomplète :{' '}
            {r.couvertureDepuis === null
              ? `aucun appel ${sourceLimite} collecté`
              : `appels ${sourceLimite} connus depuis le ${formaterJour(r.couvertureDepuis)}`}
            . Le nombre de « jamais appelés » n’est pas fiable.
          </p>
        </div>
      )}
      <div className="defilement" role="region" aria-labelledby="t-non-appeles" tabIndex={0}>
        <table>
          <caption id="t-non-appeles">Clients {r.anneeReference} par commercial (Propriétaire du contact)</caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col" className="nombre">Clients {r.anneeReference}</th>
              <th scope="col" className="nombre">Appelés (depuis {r.seuilJours} jours au plus)</th>
              <th scope="col" className="nombre">Non appelés (depuis plus de {r.seuilJours} jours)</th>
              <th scope="col" className="nombre">Jamais appelés{r.couvertureComplete ? '' : ' (non fiable)'}</th>
              <th scope="col" className="nombre">Numéro absent ou illisible</th>
            </tr>
          </thead>
          <tbody>
            {r.lignes.map((l, i) => (
              <tr key={i} className={classeLigne(l)}>
                <th scope="row">{libelle(l)}</th>
                <td className="nombre">{l.nbClients}</td>
                <td className="nombre">{l.nbAppeles}</td>
                <td className="nombre">{l.nbNonAppeles}</td>
                <td className="nombre">{l.nbJamaisAppeles}</td>
                <td className="nombre">{l.nbNumeroInexploitable}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TauxConversion({ c }: { c: Conversion }) {
  const p = c.periode;
  if (!c.disponible) {
    return (
      <div className="alerte" role="status">
        <p>Non disponible : {motifLisible(c.motif)}.</p>
      </div>
    );
  }
  return (
    <>
      <p className="note">
        Contacts du {formaterJour(p.debut)} au {formaterJour(p.fin)}. Un jour compte une fois son jour ouvré suivant terminé.{' '}
        {p.dernierJourMur === null
          ? 'Aucun jour ne compte pour l’instant.'
          : `${accorder(p.joursMurs, 'jour compte', 'jours comptent')}, jusqu’au ${formaterJour(p.dernierJourMur)} inclus.`}
      </p>
      <div className="defilement" role="region" aria-labelledby="t-conversion" tabIndex={0}>
        <table>
          <caption id="t-conversion">Contacts joints convertis en vente (le jour même ou le jour ouvré suivant, même commercial)</caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col" className="nombre">Contacts joints</th>
              <th scope="col" className="nombre">Convertis</th>
              <th scope="col" className="nombre">Taux</th>
              <th scope="col" className="nombre">Sans client rapproché</th>
              <th scope="col" className="nombre">Numéro partagé</th>
            </tr>
          </thead>
          <tbody>
            {c.lignes.map((l, i) => (
              <tr key={i} className={classeLigne(l)}>
                <th scope="row">{libelle(l)}</th>
                <td className="nombre">{l.nbContacts}</td>
                <td className="nombre">{l.nbConvertis}</td>
                <td className="nombre">{l.tauxPct === null ? '-' : `${formaterDecimale(l.tauxPct)} %`}</td>
                <td className="nombre">
                  {l.nbSansClient}
                  {l.partSansClientPct === null ? '' : ` (${formaterDecimale(l.partSansClientPct)} %)`}
                </td>
                <td className="nombre">{l.nbNumeroPartage}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Vue détaillée du lot 6 (et conversion du lot 8). Affichage seul. */
export default async function VueDetaillee({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const parametres = await searchParams;
  const aujourdhui = jourParis(new Date());
  const lecteur = creerLecteurKpiSupabase();

  async function lire<T>(quoi: string, f: () => Promise<T>): Promise<T | null> {
    try {
      return await f();
    } catch (erreur) {
      console.error(`vue détaillée, ${quoi} : ${(erreur as Error).message}`);
      return null;
    }
  }
  const historique = await lire('historique disponible', () => lecteur.historique());
  const lecture = lirePeriode(parametres, aujourdhui, historique);
  const choisie = lecture.ok ? lecture.periode : null;
  // Période refusée : aucun indicateur de période n'est lu ni affiché (jamais une autre période à sa place).
  const surPeriode = async <T,>(quoi: string, f: (d: DemandePeriode) => Promise<T>) => (choisie === null ? null : lire(quoi, () => f(choisie.demande)));
  const [taux, formats, specialites, types, sansVente, variable, nonAppeles, conversion, reglages, sources] = await Promise.all([
    surPeriode('désinscriptions', (d) => lecteur.tauxDesinscription(d)),
    surPeriode('formats', (d) => lecteur.caParDimension('format', d)),
    surPeriode('spécialités', (d) => lecteur.caParDimension('specialite', d)),
    surPeriode('types de client', (d) => lecteur.clientsParType(d)),
    lire('jours sans vente', () => lecteur.joursSansVente()),
    choisie?.mois ? lire('variable', () => lecteur.variableEstime(choisie.mois)) : null,
    lire('clients non appelés', () => lecteur.clientsNonAppeles()),
    surPeriode('conversion', (d) => lecteur.conversion(d)),
    lire<ReglageKpi[]>('réglages', () => lecteur.reglages()),
    lire<EtatSource[]>('état des collectes', () => creerLecteurSupabase().etatCollectes()),
  ]);
  const indisponible = <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>;
  const aircall = sources?.find((s) => s.source === 'aircall');

  return (
    <>
      <EnTete actif="kpi" />
      <main id="contenu">
        <h1>{titreEcran('kpi')}</h1>
        <p className="sous-titre">Données Airtable et appels, heure de Paris. Équipe, freelances et non attribués sont séparés.</p>
        <ChoixPeriode
          cle={choisie?.cle ?? 'personnalisee'}
          du={choisie?.demande.du ?? texteSaisi(parametres.du)}
          au={choisie?.cle === 'personnalisee' ? choisie.demande.jour : texteSaisi(parametres.au)}
          aujourdhui={aujourdhui}
          historique={historique}
          message={lecture.ok ? null : lecture.message}
        />

        {choisie !== null && (
          <>
            <h2>Taux de désinscription</h2>
            {taux === null ? indisponible : <Desinscriptions t={taux} />}

            <h2>CA par format et par spécialité</h2>
            <p className="note">Ventes et désinscriptions datées dans la période, heure de Paris.</p>
            {formats === null ? indisponible : <ParDimension lignes={formats} dimension="format" />}
            {specialites === null ? indisponible : <ParDimension lignes={specialites} dimension="specialite" />}

            <h2>Nouveaux clients et clients existants</h2>
            <p className="note">
              Information « {CHAMP_TYPE_CLIENT} » telle qu’elle est aujourd’hui dans Airtable, non recalculée ici. Le client d’une vente est celui de son
              inscription (ou de l’inscription annulée par la désinscription).
            </p>
            {types === null ? indisponible : <ParType r={types} />}

            <h2>Variable estimé (mois)</h2>
            {choisie.mois === null ? (
              <p role="status">Le variable se calcule par mois : choisir « Mois en cours », « Mois précédent », ou une période qui couvre un mois entier.</p>
            ) : variable === null ? (
              indisponible
            ) : (
              <Variable v={variable} />
            )}

            <h2>Conversion d’un appel décroché en vente</h2>
            <p className="note">
              Contacts joints : numéros distincts décrochés par jour, comme l’écran quotidien (Aircall et Flunter). Converti : un client de ce numéro a une
              vente du même commercial le jour même ou le jour ouvré suivant, réinscription comprise. Un numéro sans client rapproché reste compté sans
              jamais être converti.
            </p>
            {conversion === null ? indisponible : <TauxConversion c={conversion} />}
          </>
        )}

        <h2>Jours sans vente (à ce jour)</h2>
        <p className="note">Situation d’aujourd’hui, quelle que soit la période choisie.</p>
        {sansVente === null ? indisponible : <JoursSansVente lignes={sansVente} />}

        <h2>{nonAppeles?.disponible ? `Clients ${nonAppeles.anneeReference} non appelés (à ce jour)` : 'Clients de l’année écoulée non appelés (à ce jour)'}</h2>
        <p className="note">Situation d’aujourd’hui, quelle que soit la période choisie.</p>
        {nonAppeles === null ? indisponible : <NonAppeles r={nonAppeles} />}

        <h2>CA par heure au téléphone</h2>
        <p role="status">
          {aircall === undefined || aircall.nonConfiguree
            ? 'Non disponible : Aircall n’est pas encore branché.'
            : 'Non disponible : la règle de calcul reste à choisir.'}
        </p>

        <h2>Part du CA issue du Direct DPC attribué</h2>
        <p role="status">Non disponible : la règle de calcul reste à choisir.</p>

        <h2>Réglages utilisés</h2>
        {reglages === null ? (
          indisponible
        ) : (
          <ul>
            {reglages.map((r) => (
              <li key={r.cle}>
                {r.libelle} : {afficherValeurReglage(r.valeur, r.unite)}
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
