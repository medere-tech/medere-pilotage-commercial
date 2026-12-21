import { exigerAcces } from '@/lib/acces/garde';
import { EnTete } from '@/app/_composants/navigation';
import { AIRTABLE } from '@/lib/airtable/ids';
import type { EtatSource } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { formaterDate, formaterDecimale, formaterEuros, formaterReglage } from '@/lib/format/affichage';
import type {
  ClientsNonAppeles,
  ClientsParType,
  Conversion,
  Dimension,
  LigneDimension,
  LigneJoursSansVente,
  PeriodeKpi,
  ReglageKpi,
  TauxDesinscription,
  VariableEstime,
} from '@/lib/kpi/lecteur-kpi';
import { creerLecteurKpiSupabase } from '@/lib/kpi/lecteur-kpi-supabase';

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
const PERIODES: { cle: PeriodeKpi; libelle: string }[] = [
  { cle: 'semaine', libelle: 'Semaine en cours' },
  { cle: 'mois', libelle: 'Mois en cours' },
  { cle: '90_jours', libelle: '90 derniers jours' },
];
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
  inconnu: 'option inconnue du dashboard',
};

function periodeDemandee(valeur: string | string[] | undefined): PeriodeKpi {
  return PERIODES.some((p) => p.cle === valeur) ? (valeur as PeriodeKpi) : 'mois';
}

function libelle(l: { ligne: string; bloc: string; nom: string | null }): string {
  return l.ligne === 'commercial' ? (l.nom ?? '—') : `Total ${BLOCS[l.bloc] ?? l.bloc}`;
}

const classeLigne = (l: { ligne: string }) => (l.ligne === 'total' ? 'ligne-total' : undefined);
const pct = (v: string | null, vide: string) => (v === null ? vide : `${formaterDecimale(v)} %`);

function ChoixPeriode({ periode }: { periode: PeriodeKpi }) {
  return (
    <nav aria-label="Période" className="choix-periode">
      <ul>
        {PERIODES.map((p) => (
          <li key={p.cle}>
            <a href={`/kpi?periode=${p.cle}`} aria-current={p.cle === periode ? 'page' : undefined}>
              {p.libelle}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Desinscriptions({ t }: { t: TauxDesinscription }) {
  const p = t.periode;
  return (
    <>
      {p && (
        <p className="note">
          Ventes datées du {formaterDate(p.debut)} au {formaterDate(p.fin)}.{' '}
          {p.mure ? (
            <>Période mûre (au moins le délai de maturité écoulé).</>
          ) : (
            <strong>Taux provisoire : des désinscriptions peuvent encore arriver jusqu’au {formaterDate(p.mureLe)}.</strong>
          )}
        </p>
      )}
      <div className="defilement" role="region" aria-labelledby="t-desinscription" tabIndex={0}>
        <table>
          <caption id="t-desinscription">Taux de désinscription par période de vente (date CA)</caption>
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
        <p>En attente : les liens Airtable entre transactions et clients n’ont pas pu être vérifiés.</p>
        <p className="note">{r.motif}</p>
      </div>
    );
  }
  return (
    <div className="defilement" role="region" aria-labelledby="t-type" tabIndex={0}>
      <table>
        <caption id="t-type">CA net et clients par « {CHAMP_TYPE_CLIENT} » (valeur Airtable)</caption>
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
              <td>{!l.clientRattache ? 'client non rattaché (devis, lien absent)' : (l.typeClient ?? 'non renseigné')}</td>
              <td className="nombre">{formaterEuros(l.ca)}</td>
              <td className="nombre">{l.clientRattache ? l.nbClients : '—'}</td>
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
              <th scope="row">{l.nom ?? '—'}</th>
              <td>{BLOCS[l.bloc] ?? l.bloc}</td>
              <td>{l.derniereVente === null ? 'aucune dans les 400 derniers jours' : formaterDate(l.derniereVente)}</td>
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
          Estimé : {formaterReglage(p.tauxPct)} % du CA net du {formaterDate(p.debut)} au {formaterDate(p.fin)}. Le CA net du mois peut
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
                <th scope="row">{l.ligne === 'commercial' ? (l.nom ?? '—') : 'Total équipe'}</th>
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
        <p>En attente : la règle des clients de l’année écoulée n’a pas pu être vérifiée dans Airtable.</p>
        <p className="note">{r.motif}</p>
      </div>
    );
  }
  const sourceLimite = r.sourceLimitante === 'aircall' ? 'Aircall' : 'Flunter';
  return (
    <>
      <p className="note">
        Clients {r.anneeReference} sans appel sortant depuis plus de {r.seuilJours} jours (dernier appel avant le {formaterDate(r.depuis)}), seuil à ajuster. Appels en
        base : Aircall depuis le {r.aircallDepuis ? formaterDate(r.aircallDepuis) : '— (aucun)'}, Flunter depuis le{' '}
        {r.flunterDepuis ? formaterDate(r.flunterDepuis) : '— (aucun)'}.
      </p>
      {!r.couvertureComplete && (
        <div className="alerte" role="status">
          <p>
            Couverture incomplète :{' '}
            {r.couvertureDepuis === null
              ? `aucun appel ${sourceLimite} en base`
              : `appels ${sourceLimite} en base depuis le ${formaterDate(r.couvertureDepuis)}`}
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
              <th scope="col" className="nombre">Appelés (≤ {r.seuilJours} j)</th>
              <th scope="col" className="nombre">Non appelés (&gt; {r.seuilJours} j)</th>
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
        <p>Non disponible : le rapprochement des appels avec les ventes n’a pas pu être vérifié.</p>
        <p className="note">{c.motif}</p>
      </div>
    );
  }
  return (
    <>
      <p className="note">
        Du {formaterDate(p.debut)} au {formaterDate(p.fin)} :{' '}
        {p.dernierJourMur === null
          ? 'aucun jour mûr pour l’instant (un jour compte une fois son jour ouvré suivant terminé).'
          : `${p.joursMurs} jour(s) mûr(s), jusqu’au ${formaterDate(p.dernierJourMur)} inclus (un jour compte une fois son jour ouvré suivant terminé).`}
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
                <td className="nombre">{l.tauxPct === null ? '—' : `${formaterDecimale(l.tauxPct)} %`}</td>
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
  const periode = periodeDemandee((await searchParams).periode);
  const lecteur = creerLecteurKpiSupabase();

  async function lire<T>(quoi: string, f: () => Promise<T>): Promise<T | null> {
    try {
      return await f();
    } catch (erreur) {
      console.error(`vue détaillée, ${quoi} : ${(erreur as Error).message}`);
      return null;
    }
  }
  // C26 : semaine ou mois seulement ; sur « 90 derniers jours », le mois en cours.
  const periodeConversion = periode === 'semaine' ? 'semaine' : 'mois';
  const [taux, formats, specialites, types, sansVente, variable, nonAppeles, conversion, reglages, sources] = await Promise.all([
    lire('désinscriptions', () => lecteur.tauxDesinscription(periode)),
    lire('formats', () => lecteur.caParDimension('format', periode)),
    lire('spécialités', () => lecteur.caParDimension('specialite', periode)),
    lire('types de client', () => lecteur.clientsParType(periode)),
    lire('jours sans vente', () => lecteur.joursSansVente()),
    lire('variable', () => lecteur.variableEstime()),
    lire('clients non appelés', () => lecteur.clientsNonAppeles()),
    lire('conversion', () => lecteur.conversion(periodeConversion)),
    lire<ReglageKpi[]>('réglages', () => lecteur.reglages()),
    lire<EtatSource[]>('état des collectes', () => creerLecteurSupabase().etatCollectes()),
  ]);
  const indisponible = <p role="alert">Chiffres indisponibles : la base n’a pas répondu. Réessayer dans quelques minutes.</p>;
  const aircall = sources?.find((s) => s.source === 'aircall');

  return (
    <>
      <EnTete actif="kpi" />
      <main id="contenu">
        <h1>Vue détaillée</h1>
        <p className="sous-titre">Données Airtable et appels, heure de Paris. Équipe, freelances et non attribués sont séparés.</p>
        <ChoixPeriode periode={periode} />

        <h2>Taux de désinscription</h2>
        {taux === null ? indisponible : <Desinscriptions t={taux} />}

        <h2>CA par format et par spécialité</h2>
        {formats === null ? indisponible : <ParDimension lignes={formats} dimension="format" />}
        {specialites === null ? indisponible : <ParDimension lignes={specialites} dimension="specialite" />}

        <h2>Nouveaux clients et clients existants</h2>
        <p className="note">
          Valeur du champ Airtable « {CHAMP_TYPE_CLIENT} », non recalculée par le dashboard. Client d’une transaction : par les liens Airtable
          (inscription, ou inscription annulée par la désinscription).
        </p>
        {types === null ? indisponible : <ParType r={types} />}

        <h2>Jours sans vente</h2>
        {sansVente === null ? indisponible : <JoursSansVente lignes={sansVente} />}

        <h2>Variable estimé (mois en cours)</h2>
        {variable === null ? indisponible : <Variable v={variable} />}

        <h2>{nonAppeles?.disponible ? `Clients ${nonAppeles.anneeReference} non appelés` : 'Clients de l’année écoulée non appelés'}</h2>
        {nonAppeles === null ? indisponible : <NonAppeles r={nonAppeles} />}

        <h2>Conversion appel décroché → vente ({periodeConversion === 'semaine' ? 'semaine en cours' : 'mois en cours'})</h2>
        {periode === '90_jours' && <p className="note">Le taux de conversion se lit à la semaine ou au mois : mois en cours affiché.</p>}
        <p className="note">
          Contacts joints : numéros distincts décrochés par jour, comme l’écran quotidien (Aircall et Flunter). Converti : un client de ce numéro
          a une vente du même commercial le jour même ou le jour ouvré suivant, réinscription comprise. Un numéro sans client rapproché reste
          dans la base sans jamais être converti.
        </p>
        {conversion === null ? indisponible : <TauxConversion c={conversion} />}

        <h2>CA par heure au téléphone</h2>
        <p role="status">
          {aircall === undefined || aircall.nonConfiguree
            ? 'Non disponible : Aircall non configuré.'
            : 'Non disponible : la règle de calcul reste à trancher (question ouverte au cadrage). Aucun calcul sur Flunter seul.'}
        </p>

        <h2>Part du CA issue du Direct DPC attribué</h2>
        <p role="status">En attente de la décision de Laura (question ouverte au cadrage) : deux lectures possibles des données Airtable.</p>

        <h2>Réglages utilisés</h2>
        {reglages === null ? (
          indisponible
        ) : (
          <ul>
            {reglages.map((r) => (
              <li key={r.cle}>
                {r.libelle} : {formaterReglage(r.valeur)} {r.unite}
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
