import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { CalculTotal, PasEncore, type Pour } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import type { LigneDevisEnAttente, LigneSignature, SyntheseClients } from '@/lib/alertes/lecteur-pilotage';
import { AIRTABLE } from '@/lib/airtable/ids';
import { CA_TOTAL } from '@/lib/constats/phrases';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterNombre, formaterPct, formaterPctRond } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import type { ClientsParType, Conversion, Dimension, LigneAnciennete, LigneCa, LigneDecroche, LignePart, TauxDesinscription, Tranche } from '@/lib/kpi/lecteur-kpi';
import type { ClePeriode } from '@/lib/kpi/periode';

import { Barres, equipe, Grand, jours, Ligne, NonLu, Question, Volet, type Barre } from './commun';

/* Les quatre questions de la maquette : une carte sur ordinateur, une carte repliable sur téléphone, mêmes chiffres. */

/** Forme d'une carte pendant sa lecture. */
export function QuestionAttente({ id, titre }: { id: string; titre: string }) {
  return (
    <Question id={id} titre={titre} partout>
      <p className="lecture" role="status">
        Lecture en cours
      </p>
      <div className="squelette squelette-question" aria-hidden="true" />
    </Question>
  );
}

export const TITRES = { 't-appels': 'Les appels deviennent-ils des ventes\u00a0?', 't-signature': 'Les devis se signent-ils\u00a0?', 't-clients': 'Les clients reviennent-ils\u00a0?', 't-ca': 'D’où vient le CA\u00a0?' } as const;

const PLUS_TARD = 'Pas encore disponible';
const SANS_CHIFFRE = '-';
/** Un chiffre qui arrive après le reste de la carte ne la retient pas. */
const Attendu = ({ children }: { children: ReactNode }) => <Suspense fallback={<span className="attente">quelques secondes</span>}>{children}</Suspense>;

async function TauxAvant({ avant, cle }: { avant: Promise<Conversion | null>; cle: ClePeriode }) {
  const c = await avant;
  const taux = c?.disponible ? (equipe(c.lignes)[0]?.tauxPct ?? null) : null;
  return taux === null ? null : <>{`, ${formaterPct(taux)} ${cle === '90_jours' ? 'sur les 90 jours précédents' : 'sur la période précédente'}`}</>;
}

/** Appels vers ventes (C26). Les appels décrochés sont ceux des jours comptés dans les contacts joints. */
export async function Appels(p: { lecture: Promise<Conversion | null>; decroches: Promise<number | null>; avant: Promise<Conversion | null>; cle: ClePeriode }) {
  const [c, decroches] = await Promise.all([p.lecture, p.decroches]);
  const e = c?.disponible ? equipe(c.lignes)[0] : undefined;
  const taux = e?.tauxPct ?? null;
  const barres = (convertis: string): Barre[] =>
    e === undefined
      ? []
      : [
          ...(decroches === null ? [] : [{ nom: 'Appels décrochés', valeur: formaterNombre(decroches), taille: decroches }]),
          { nom: 'Contacts joints', valeur: formaterNombre(e.nbContacts), taille: e.nbContacts },
          { nom: convertis, valeur: formaterNombre(e.nbConvertis), taille: e.nbConvertis },
        ];
  const vide =
    c === null ? (
      <NonLu />
    ) : !c.disponible ? (
      <p className="vide" role="status">
        Non disponible : {motifLisible(c.motif)}.
      </p>
    ) : taux === null ? (
      <p className="vide">Aucun contact joint sur cette période.</p>
    ) : null;
  const parHeure = (
    <dl className="lignes">
      <Ligne nom="CA par heure au téléphone">
        <PasEncore>{PLUS_TARD}</PasEncore>
      </Ligne>
    </dl>
  );
  return (
    <>
      <Question id="t-appels" titre={TITRES['t-appels']}>
        {vide ?? (
          <>
            <Grand chiffre={formaterPct(taux!)}>
              des contacts joints achètent
              <Suspense fallback={null}>
                <TauxAvant avant={p.avant} cle={p.cle} />
              </Suspense>
            </Grand>
            <Barres barres={barres('Convertis en vente sous 1 jour')} classe="barres-larges" />
          </>
        )}
        {parHeure}
        <Calcul>
          <p>Contact joint : un numéro différent qui a décroché, par jour. Converti : un client de ce numéro a une vente du même commercial le jour même ou le jour ouvré suivant.</p>
          {c !== null && (
            <p>
              Un jour compte une fois son jour ouvré suivant terminé.{' '}
              {c.periode.dernierJourMur === null ? 'Aucun jour ne compte pour l’instant.' : `${accorder(c.periode.joursMurs, 'jour compte', 'jours comptent')}, jusqu’au ${formaterJour(c.periode.dernierJourMur)} inclus.`}
            </p>
          )}
          {e !== undefined && e.partSansClientPct !== null && (
            <p>
              Numéro absent d’Airtable : {formaterPct(e.partSansClientPct)} des contacts joints, comptés comme non convertis. Numéro partagé par plusieurs clients : {accorder(e.nbNumeroPartage, 'contact', 'contacts')}.
            </p>
          )}
        </Calcul>
      </Question>
      <Volet titre={TITRES['t-appels']} chiffre={taux === null ? SANS_CHIFFRE : formaterPct(taux)} ouvert>
        {vide ?? <Barres barres={barres('Convertis')} />}
        {parHeure}
      </Volet>
    </>
  );
}

const TRANCHES: { cle: Tranche; nom: string; ton?: Barre['ton'] }[] = [
  { cle: 'jusqu_a_7', nom: '7 jours ou moins' },
  { cle: 'de_8_a_30', nom: 'De 8 à 30 jours', ton: 'barre-alerte' },
  { cle: 'de_31_a_90', nom: 'Plus de 30 jours', ton: 'barre-erreur' },
];

/** Nombre de devis de l'équipe à relancer (C33), compté par la base. */
const nbARelancer = (decroche: LigneDecroche[] | null): number | null => decroche?.find((l) => l.ligne === 'total')?.mesures.devis_en_attente.nbDetail ?? null;

async function LienRelances({ decroche }: { decroche: Promise<LigneDecroche[] | null> }) {
  const nb = nbARelancer(await decroche);
  return <>{nb === null ? 'Voir les devis à relancer' : nb === 0 ? 'Aucun devis à relancer' : `Voir ${nb > 1 ? `les ${formaterNombre(nb)}` : 'le'} devis à relancer`}</>;
}

/** Signature (C16) et devis en attente par ancienneté (C44). */
export async function Signature(p: { signature: Promise<LigneSignature[] | null>; attente: Promise<LigneDevisEnAttente[] | null>; anciennete: Promise<LigneAnciennete[] | null>; decroche: Promise<LigneDecroche[] | null> }) {
  const [signature, attente, anciennete] = await Promise.all([p.signature, p.attente, p.anciennete]);
  const s = signature === null ? undefined : equipe(signature)[0];
  const a = attente === null ? undefined : equipe(attente)[0];
  const tranches = anciennete === null ? [] : equipe(anciennete);
  const archives = tranches.find((t) => t.tranche === 'archives');
  const taux = s?.tauxPct ?? null;
  const vide = signature === null ? <NonLu /> : taux === null ? <p className="vide">Aucun devis créé sur cette période.</p> : null;
  const barres = (avecNombre: boolean): Barre[] =>
    TRANCHES.map(({ cle, nom, ton }) => {
      const t = tranches.find((x) => x.tranche === cle);
      const montant = formaterEurosRonds(t?.montant ?? '0.00');
      return { nom, ton, valeur: avecNombre ? `${formaterNombre(t?.nbDevis ?? 0)} devis, ${montant}` : montant, taille: Number(t?.montant ?? 0) };
    });
  const nonLus = attente === null || anciennete === null ? <NonLu quoi="Devis en attente non lus" /> : null;
  return (
    <>
      <Question id="t-signature" titre={TITRES['t-signature']}>
        {vide ?? <Grand chiffre={formaterPctRond(taux!)}>des devis sont signés{s!.delaiMoyenJours !== null && `, en ${jours(s!.delaiMoyenJours)} en moyenne`}</Grand>}
        {nonLus ?? (
          <>
            {a && (
              <p className="sous-titre">
                {formaterNombre(a.nbDevis)} devis en attente, {formaterEuros(a.montant)}, par ancienneté
              </p>
            )}
            <Barres barres={barres(true)} />
            {archives !== undefined && archives.nbDevis > 0 && (
              <p className="note">
                {accorder(archives.nbDevis, 'devis archivé', 'devis archivés')} à part, {formaterEurosRonds(archives.montant)}
              </p>
            )}
            <Link href="/devis-clients" className="lien-carte">
              <Suspense fallback="Voir les devis à relancer">
                <LienRelances decroche={p.decroche} />
              </Suspense>
            </Link>
          </>
        )}
        <Calcul>
          <p>Parmi les devis créés dans la période : devis signés divisés par devis créés. Délai : du jour de création au jour de signature, week-ends compris.</p>
          <p>Devis en attente : situation d’aujourd’hui, quelle que soit la période. Un devis resté trop longtemps sans signature est archivé : il quitte les devis en attente, mais reste dans les devis créés.</p>
        </Calcul>
      </Question>
      <Volet titre={TITRES['t-signature']} chiffre={taux === null ? SANS_CHIFFRE : formaterPctRond(taux)} ouvert>
        {vide}
        <dl className="lignes">
          {s !== undefined && s.delaiMoyenJours !== null && <Ligne nom="Délai moyen">{jours(s.delaiMoyenJours)}</Ligne>}
          {a && (
            <Ligne nom="En attente">
              {formaterNombre(a.nbDevis)}, pour {formaterEurosRonds(a.montant)}
            </Ligne>
          )}
        </dl>
        {nonLus ?? <Barres barres={barres(false)} />}
      </Volet>
    </>
  );
}

async function NonAppeles({ lecture }: { lecture: Promise<LigneDecroche[] | null> }) {
  const m = (await lecture)?.find((l) => l.ligne === 'total')?.mesures.clients_non_appeles;
  if (!m) return <span role="alert">non lu</span>;
  return m.nb === null || m.motif === 'indisponible' ? <span className="attente">Non disponible</span> : <>{formaterNombre(m.nb)}</>;
}

/** Libellés de la maquette pour les deux valeurs d'Airtable ; tout le reste est nommé sous la barre. */
const TYPES = [
  { type: 'Existant', nom: 'Récurrents', classe: 'part-recurrents' },
  { type: 'Nouveau', nom: 'Nouveaux', classe: 'part-nouveaux' },
] as const;

function PartsType({ types }: { types: ClientsParType | null }) {
  if (types === null) return <NonLu quoi="CA par type de client non lu" />;
  if (!types.disponible) {
    return (
      <p className="vide" role="status">
        CA par type de client : pas encore disponible. {types.motif.charAt(0).toUpperCase()}
        {types.motif.slice(1)}.
      </p>
    );
  }
  const lignes = equipe(types.lignes);
  if (lignes.length === 0) return <p className="vide">Aucune vente sur cette période.</p>;
  if (lignes.some((l) => l.partPct === null)) return <p className="vide">Part du CA par type de client : pas de part quand le CA de la période est nul ou négatif.</p>;
  const connus = TYPES.flatMap((t) => {
    const l = lignes.find((x) => x.clientRattache && x.typeClient === t.type);
    return l ? [{ ...t, part: l.partPct! }] : [];
  });
  const autres = lignes.filter((l) => !(l.clientRattache && TYPES.some((t) => t.type === l.typeClient)));
  return (
    <div className="part-du-ca">
      <h3>Part du CA</h3>
      {connus.length > 0 && (
        <ul>
          {connus.map((t) => (
            <li key={t.type} className={t.classe} style={{ flexGrow: Math.max(0, Number(t.part)) }}>
              {t.nom} {formaterPctRond(t.part)}
            </li>
          ))}
        </ul>
      )}
      {autres.length > 0 && <p className="note">{autres.map((l) => `${!l.clientRattache ? 'Client non retrouvé' : (l.typeClient ?? 'Type non renseigné')} ${formaterPctRond(l.partPct!)}`).join(', ')}</p>}
    </div>
  );
}

/** Clients à réinscrire (C17), type de client, clients non appelés (C23) et désinscriptions (C22). */
export async function Clients(p: { clients: Promise<SyntheseClients | null>; types: Promise<ClientsParType | null>; taux: Promise<TauxDesinscription | null>; decroche: Promise<LigneDecroche[] | null>; joursSansAppel: Promise<string | null> }) {
  const [clients, types, taux, delai] = await Promise.all([p.clients, p.types, p.taux, p.joursSansAppel]);
  const e = clients?.disponible ? equipe(clients.lignes)[0] : undefined;
  const annee = clients?.disponible ? clients.anneeReference : null;
  const vide =
    clients === null ? (
      <NonLu />
    ) : !e ? (
      <p className="vide" role="status">
        Clients à réinscrire non disponibles : la règle n’a pas pu être vérifiée dans Airtable.
      </p>
    ) : null;
  const d = taux === null ? undefined : equipe(taux.lignes)[0];
  // C22 : le taux est toujours affiché, « Provisoire » dit seulement qu'il peut encore bouger.
  const provisoire = taux !== null && taux.periode !== null && taux.periode.joursRecents > 0 ? taux.periode : null;
  const depuis = delai === null ? 'depuis longtemps' : `depuis plus de ${delai} jours`;
  const nonAppeles = (
    <Attendu>
      <NonAppeles lecture={p.decroche} />
    </Attendu>
  );
  const nouveaux = types?.disponible ? (equipe(types.lignes).find((l) => l.clientRattache && l.typeClient === 'Nouveau')?.partPct ?? null) : null;
  return (
    <>
      <Question id="t-clients" titre={TITRES['t-clients']}>
        {vide ?? (
          <Grand chiffre={formaterNombre(e!.nbAReinscrire)}>
            {e!.nbAReinscrire > 1 ? 'clients' : 'client'} de {annee} pas encore {e!.nbAReinscrire > 1 ? 'réinscrits' : 'réinscrit'}, {formaterEuros(e!.montantReference)} l’an dernier
          </Grand>
        )}
        <PartsType types={types} />
        <dl className="lignes">
          <Ligne nom={`Clients non appelés ${depuis}`}>{nonAppeles}</Ligne>
          {taux !== null && (
            <Ligne
              nom={
                <>
                  Désinscriptions{' '}
                  {provisoire !== null && (
                    <Etiquette ton="alerte" icone="horloge">
                      Provisoire
                    </Etiquette>
                  )}
                </>
              }
            >
              {!d || d.tauxMontantPct === null ? 'Aucun inscrit' : `${formaterPct(d.tauxMontantPct)} du montant${d.tauxNombrePct === null ? '' : `, ${formaterPct(d.tauxNombrePct)} en nombre`}`}
            </Ligne>
          )}
        </dl>
        {taux === null && <NonLu quoi="Désinscriptions non lues" />}
        {provisoire !== null && <p className="note">Le taux de désinscription reste provisoire pendant {accorder(provisoire.delaiJours, 'jour', 'jours')}, le temps que les désinscriptions arrivent.</p>}
        <Calcul>
          <p>Clients à réinscrire et non appelés : situation d’aujourd’hui, quelle que soit la période. Le délai sans appel se change dans la page Réglages.</p>
          <p>Type de client : information telle qu’elle est aujourd’hui dans Airtable. Client non retrouvé : vente sans inscription reliée à un client.</p>
        </Calcul>
      </Question>
      <Volet titre={TITRES['t-clients']} chiffre={e ? formaterNombre(e.nbAReinscrire) : SANS_CHIFFRE}>
        {vide}
        {taux === null && <NonLu quoi="Désinscriptions non lues" />}
        <dl className="lignes">
          {e && (
            <Ligne nom={`Clients de ${annee} à réinscrire`}>
              {formaterNombre(e.nbAReinscrire)}, pour {formaterEurosRonds(e.montantReference)}
            </Ligne>
          )}
          <Ligne nom={delai === null ? 'Non appelés depuis longtemps' : `Non appelés depuis ${delai} jours`}>{nonAppeles}</Ligne>
          <Ligne nom="Nouveaux clients">{types === null ? <span role="alert">non lu</span> : nouveaux === null ? types.disponible ? 'Aucune part' : <PasEncore>{PLUS_TARD}</PasEncore> : `${formaterPctRond(nouveaux)} du CA`}</Ligne>
          {d && d.tauxMontantPct !== null && <Ligne nom="Désinscriptions, montant">{formaterPct(d.tauxMontantPct)}</Ligne>}
          {d && d.tauxNombrePct !== null && <Ligne nom="Désinscriptions, nombre">{formaterPct(d.tauxNombrePct)}</Ligne>}
        </dl>
        {provisoire !== null && (
          <p>
            <Etiquette ton="alerte" icone="horloge">
              Désinscriptions provisoires
            </Etiquette>
          </p>
        )}
      </Volet>
    </>
  );
}

const F = AIRTABLE.tables.transactions.champs.format.options;
/** Code stocké → nom de l'option Airtable (module d'IDs) ; « inconnu » : option que le code ne connaît pas. */
const LIBELLES_FORMAT: Record<string, string> = {
  e_learning: F.eLearning.nom,
  classe_virtuelle: F.classeVirtuelle.nom,
  presentiel: F.presentiel.nom,
  hybride: F.hybride.nom,
  classe_virtuelle_en_double: F.classeVirtuelleEnDouble.nom,
  inconnu: 'Format inconnu',
};

function nomPart(l: LignePart, dimension: Dimension): string {
  if (l.type === 'autres') return 'Autres';
  if (l.valeur === null) return 'Non renseigné';
  return dimension === 'format' ? (LIBELLES_FORMAT[l.valeur] ?? l.valeur) : l.valeur;
}

/** Couleurs de la maquette, dans l'ordre des spécialités ; « Autres » et « Non renseigné » ont toujours la leur. */
const serie = (l: LignePart, i: number) => (l.type === 'autres' ? 'teinte-7' : l.type === 'non_renseigne' ? 'teinte-8' : `teinte-${i + 1}`);

function Parts({ parts: lignes, dimension, titre }: { parts: LignePart[] | null; dimension: Dimension; titre?: string }) {
  if (lignes === null) return <NonLu quoi={`${dimension === 'format' ? 'Par format' : 'Par spécialité'} : non lu`} />;
  if (lignes.length === 0) return null;
  return (
    <Barres
      titre={titre}
      barres={lignes.map((l, i) => ({
        nom: nomPart(l, dimension),
        valeur: l.partPct === null ? formaterEurosRonds(l.ca) : formaterPctRond(l.partPct),
        taille: Number(l.partPct ?? 0),
        ton: dimension === 'specialite' ? serie(l, i) : undefined,
      }))}
    />
  );
}

const SUR_PERIODE: Record<ClePeriode, string> = { semaine: 'cette semaine', semaine_precedente: 'la semaine précédente', mois: 'ce mois', mois_precedent: 'le mois précédent', '90_jours': 'sur 90 jours', personnalisee: 'sur la période' };

type Origine = { ca: Promise<LigneCa[] | null>; specialites: Promise<LignePart[] | null>; formats: Promise<LignePart[] | null>; cle: ClePeriode };

/** CA de la période, parts par spécialité et par format (C45) : une carte pour l'équipe, une pour toutes les ventes. */
export async function OrigineCa(p: Origine & { pour?: Pour }) {
  const pour = p.pour ?? 'equipe';
  const [ca, specialites, formats] = await Promise.all([p.ca, p.specialites, p.formats]);
  const siennes = <T extends { bloc: string; ligne: string }>(lignes: T[] | null) => lignes?.filter((l) => l.bloc === pour && l.ligne === 'total') ?? null;
  const e = siennes(ca)?.[0];
  const [id, titre] = pour === 'equipe' ? (['t-ca', TITRES['t-ca']] as const) : (['t-ca-total', CA_TOTAL] as const);
  const vide = ca === null ? <NonLu quoi="CA non lu" /> : !e || e.nbTransactions === 0 ? <p className="vide">Aucune vente sur cette période.</p> : null;
  return (
    <>
      <Question id={id} titre={titre}>
        {vide ?? (
          <Grand chiffre={formaterEurosRonds(e!.ca)}>
            {SUR_PERIODE[p.cle]}.{pour === 'equipe' && ' Part du Direct DPC : pas encore disponible.'}
          </Grand>
        )}
        <div className="deux-parts">
          <Parts parts={siennes(specialites)} dimension="specialite" titre="Par spécialité" />
          <Parts parts={siennes(formats)} dimension="format" titre="Par format" />
        </div>
        <Calcul>
          {pour === 'total' && <CalculTotal />}
          <p>CA des ventes et des désinscriptions datées dans la période. Les cinq plus gros montants, puis toutes les autres valeurs ensemble. Le CA sans spécialité ou sans format est montré à part.</p>
          <p>Les parts sont arrondies : leur somme peut différer un peu de 100.</p>
        </Calcul>
      </Question>
      <Volet titre={titre} chiffre={vide === null ? formaterEurosRonds(e!.ca) : SANS_CHIFFRE} ouvert>
        {vide}
        {pour === 'equipe' && (
          <dl className="lignes">
            <Ligne nom="Venant du Direct DPC">
              <PasEncore>{PLUS_TARD}</PasEncore>
            </Ligne>
          </dl>
        )}
        <Parts parts={siennes(specialites)} dimension="specialite" />
        <Parts parts={siennes(formats)} dimension="format" />
      </Volet>
    </>
  );
}
