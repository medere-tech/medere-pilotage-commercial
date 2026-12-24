import Link from 'next/link';
import { Suspense } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { Etiquette } from '@/app/_composants/icones';
import type { LigneDevisEnAttente, LigneSignature, SyntheseClients } from '@/lib/alertes/lecteur-pilotage';
import { AIRTABLE } from '@/lib/airtable/ids';
import { accorder } from '@/lib/format/accords';
import { formaterDecimale, formaterEuros, formaterJour } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import type { ClientsParType, Conversion, Dimension, LigneAnciennete, LigneCa, LigneDecroche, LignePart, TauxDesinscription, Tranche } from '@/lib/kpi/lecteur-kpi';

import { Barres, Detail, equipe, Grand, jours, nombre, NonLu, pct, Question, rangee, type Barre } from './commun';

/** Forme d'une carte pendant sa lecture. */
export function QuestionAttente({ id, titre }: { id: string; titre: string }) {
  return (
    <Question id={id} titre={titre}>
      <p className="lecture" role="status">
        Lecture en cours
      </p>
      <div className="squelette squelette-question" aria-hidden="true" />
    </Question>
  );
}

export const TITRES = { 't-appels': 'Les appels deviennent-ils des ventes\u00a0?', 't-signature': 'Les devis se signent-ils\u00a0?', 't-clients': 'Les clients reviennent-ils\u00a0?', 't-ca': 'D’où vient le CA\u00a0?' } as const;

/** Appels vers ventes (C26). */
export async function Appels({ lecture }: { lecture: Promise<Conversion | null> }) {
  const c = await lecture;
  const e = c?.disponible ? equipe(c.lignes)[0] : undefined;
  return (
    <Question id="t-appels" titre={TITRES['t-appels']}>
      {c === null ? (
        <NonLu />
      ) : !c.disponible ? (
        <p className="vide" role="status">
          Non disponible : {motifLisible(c.motif)}.
        </p>
      ) : !e || e.tauxPct === null ? (
        <p className="vide">Aucun contact joint sur cette période.</p>
      ) : (
        <>
          <Grand chiffre={pct(e.tauxPct)}>des contacts joints achètent</Grand>
          <Barres
            barres={[
              { nom: 'Contacts joints', valeur: nombre(e.nbContacts), taille: e.nbContacts },
              { nom: 'Convertis en vente', valeur: nombre(e.nbConvertis), taille: e.nbConvertis },
            ]}
          />
        </>
      )}
      <dl className="lignes">
        <div>
          <dt>CA par heure au téléphone</dt>
          <dd className="attente">Pas encore disponible</dd>
        </div>
      </dl>
      {c?.disponible && (
        <Detail
          id="d-appels"
          titre="Contacts joints convertis en vente"
          colonnes={['Contacts joints', 'Convertis', 'Taux', 'Numéro absent d’Airtable', 'Numéro partagé']}
          rangees={c.lignes.map((l) =>
            rangee(l, 'c', [nombre(l.nbContacts), nombre(l.nbConvertis), l.tauxPct === null ? '-' : pct(l.tauxPct), `${nombre(l.nbSansClient)}${l.partSansClientPct === null ? '' : ` (${pct(l.partSansClientPct)})`}`, nombre(l.nbNumeroPartage)]),
          )}
        />
      )}
      <Calcul>
        <p>Contact joint : un numéro différent qui a décroché, par jour. Converti : un client de ce numéro a une vente du même commercial le jour même ou le jour ouvré suivant.</p>
        {c !== null && (
          <p>
            Un jour compte une fois son jour ouvré suivant terminé.{' '}
            {c.periode.dernierJourMur === null ? 'Aucun jour ne compte pour l’instant.' : `${accorder(c.periode.joursMurs, 'jour compte', 'jours comptent')}, jusqu’au ${formaterJour(c.periode.dernierJourMur)} inclus.`}
          </p>
        )}
      </Calcul>
    </Question>
  );
}

const TRANCHES: { cle: Tranche; nom: string; ton?: Barre['ton'] }[] = [
  { cle: 'jusqu_a_7', nom: '7 jours ou moins' },
  { cle: 'de_8_a_30', nom: 'De 8 à 30 jours', ton: 'alerte' },
  { cle: 'de_31_a_90', nom: 'Plus de 30 jours', ton: 'erreur' },
];

/** Signature (C16) et devis en attente par ancienneté (C44). */
export async function Signature(p: { signature: Promise<LigneSignature[] | null>; attente: Promise<LigneDevisEnAttente[] | null>; anciennete: Promise<LigneAnciennete[] | null> }) {
  const [signature, attente, anciennete] = await Promise.all([p.signature, p.attente, p.anciennete]);
  const s = signature === null ? undefined : equipe(signature)[0];
  const a = attente === null ? undefined : equipe(attente)[0];
  const tranches = anciennete === null ? [] : equipe(anciennete);
  const archives = tranches.find((t) => t.tranche === 'archives');
  return (
    <Question id="t-signature" titre={TITRES['t-signature']}>
      {signature === null ? (
        <NonLu />
      ) : !s || s.tauxPct === null ? (
        <p className="vide">Aucun devis créé sur cette période.</p>
      ) : (
        <Grand chiffre={pct(s.tauxPct)}>des devis créés sont signés{s.delaiMoyenJours !== null && `, en ${jours(s.delaiMoyenJours)} en moyenne`}</Grand>
      )}
      {attente === null || anciennete === null ? (
        <NonLu quoi="Devis en attente non lus" />
      ) : (
        <>
          {a && (
            <p className="note">
              Aujourd’hui : {nombre(a.nbDevis)} devis en attente, pour {formaterEuros(a.montant)}, par ancienneté
            </p>
          )}
          <Barres
            barres={TRANCHES.map(({ cle, nom, ton }) => {
              const t = tranches.find((x) => x.tranche === cle);
              return { nom, ton, valeur: `${nombre(t?.nbDevis ?? 0)} devis, ${formaterEuros(t?.montant ?? '0.00')}`, taille: t?.nbDevis ?? 0 };
            })}
          />
          {archives !== undefined && archives.nbDevis > 0 && (
            <p className="note">
              {accorder(archives.nbDevis, 'devis archivé', 'devis archivés')} à part, pour {formaterEuros(archives.montant)}
            </p>
          )}
          <p>
            <a href="#devis" className="lien-carte">
              Voir les devis à relancer
            </a>
          </p>
        </>
      )}
      {signature !== null && (
        <Detail
          id="d-signature"
          titre="Devis créés dans la période, et signés"
          colonnes={['Créés', 'Signés', 'Taux', 'Délai moyen']}
          rangees={signature.map((l) => rangee(l, 's', [nombre(l.nbCrees), nombre(l.nbSignes), l.tauxPct === null ? '-' : pct(l.tauxPct), l.delaiMoyenJours === null ? '-' : jours(l.delaiMoyenJours)]))}
        />
      )}
      <Calcul>
        <p>Parmi les devis créés dans la période : devis signés divisés par devis créés. Délai : du jour de création au jour de signature, week-ends compris.</p>
        <p>Un devis resté trop longtemps sans signature est archivé : il quitte les devis en attente, mais reste dans les devis créés.</p>
      </Calcul>
    </Question>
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

async function NonAppeles({ lecture }: { lecture: Promise<LigneDecroche[] | null> }) {
  const m = (await lecture)?.find((l) => l.ligne === 'total')?.mesures.clients_non_appeles;
  if (!m) return <span role="alert">non lu</span>;
  return m.nb === null || m.motif === 'indisponible' ? <span className="attente">Non disponible</span> : <>{`${nombre(m.nb)}${m.valeur === null ? '' : `, soit ${pct(m.valeur)}`}`}</>;
}

function Desinscriptions({ taux }: { taux: TauxDesinscription | null }) {
  if (taux === null) return <NonLu quoi="Désinscriptions non lues" />;
  const e = equipe(taux.lignes)[0];
  const mention = taux.periode === null ? null : mentionProvisoire(taux.periode);
  return (
    <>
      <dl className="lignes">
        <div>
          <dt>
            Désinscriptions{' '}
            {mention !== null && (
              <Etiquette ton="alerte" icone="horloge">
                Provisoire
              </Etiquette>
            )}
          </dt>
          <dd>{!e || e.tauxMontantPct === null ? 'Aucun inscrit' : `${pct(e.tauxMontantPct)} du montant${e.tauxNombrePct === null ? '' : `, ${pct(e.tauxNombrePct)} en nombre`}`}</dd>
        </div>
      </dl>
      {mention !== null && <p className="note">{mention}</p>}
      <Detail
        id="d-desinscriptions"
        sujet="désinscriptions"
        titre="Désinscriptions par période de vente"
        colonnes={['Montant inscrit', 'Montant désinscrit', 'Taux en montant', 'Inscriptions', 'Désinscriptions', 'Taux en nombre']}
        rangees={taux.lignes.map((l) =>
          rangee(l, 'd', [
            formaterEuros(l.montantInscrit),
            formaterEuros(l.montantDesinscrit),
            l.tauxMontantPct === null ? 'Aucun inscrit' : pct(l.tauxMontantPct),
            nombre(l.nbInscriptions),
            nombre(l.nbDesinscriptions),
            l.tauxNombrePct === null ? 'Aucun inscrit' : pct(l.tauxNombrePct),
          ]),
        )}
      />
    </>
  );
}

function ParType({ types }: { types: ClientsParType | null }) {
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
  return (
    <Barres
      titre="CA de la période par type de client"
      barres={lignes.map((l) => ({ nom: !l.clientRattache ? 'Client non retrouvé' : (l.typeClient ?? 'Non renseigné'), valeur: formaterEuros(l.ca), taille: Number(l.ca) }))}
    />
  );
}

/** Clients à réinscrire (C17), type de client, clients non appelés (C23) et désinscriptions (C22). */
export async function Clients(p: { clients: Promise<SyntheseClients | null>; types: Promise<ClientsParType | null>; taux: Promise<TauxDesinscription | null>; decroche: Promise<LigneDecroche[] | null> }) {
  const [clients, types, taux] = await Promise.all([p.clients, p.types, p.taux]);
  const e = clients?.disponible ? equipe(clients.lignes)[0] : undefined;
  return (
    <Question id="t-clients" titre={TITRES['t-clients']}>
      {clients === null ? (
        <NonLu />
      ) : !clients.disponible || !e ? (
        <p className="vide" role="status">
          Clients à réinscrire non disponibles : la règle n’a pas pu être vérifiée dans Airtable.
        </p>
      ) : (
        <Grand chiffre={nombre(e.nbAReinscrire)}>
          {e.nbAReinscrire > 1 ? 'clients' : 'client'} de {clients.anneeReference} pas encore {e.nbAReinscrire > 1 ? 'réinscrits' : 'réinscrit'}, {formaterEuros(e.montantReference)} cette année-là
        </Grand>
      )}
      <ParType types={types} />
      <dl className="lignes">
        <div>
          <dt>Clients non appelés depuis longtemps</dt>
          <dd>
            <Suspense fallback={<span className="attente">quelques secondes</span>}>
              <NonAppeles lecture={p.decroche} />
            </Suspense>
          </dd>
        </div>
      </dl>
      <Desinscriptions taux={taux} />
      <Calcul>
        <p>Clients à réinscrire et non appelés : situation d’aujourd’hui, quelle que soit la période. Le délai sans appel se change dans la page Réglages.</p>
        <p>Type de client : information telle qu’elle est aujourd’hui dans Airtable. Client non retrouvé : vente sans inscription reliée à un client.</p>
      </Calcul>
    </Question>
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
  if (l.type === 'autres') return `Autres (${l.nbValeurs})`;
  if (l.valeur === null) return 'Non renseigné';
  return dimension === 'format' ? (LIBELLES_FORMAT[l.valeur] ?? l.valeur) : l.valeur;
}

function Parts({ parts, dimension }: { parts: LignePart[] | null; dimension: Dimension }) {
  const titre = dimension === 'format' ? 'Par format' : 'Par spécialité';
  if (parts === null) return <NonLu quoi={`${titre} : non lu`} />;
  const lignes = equipe(parts);
  if (lignes.length === 0) return null;
  return <Barres titre={titre} barres={lignes.map((l) => ({ nom: nomPart(l, dimension), valeur: l.partPct === null ? formaterEuros(l.ca) : pct(l.partPct), taille: Number(l.partPct ?? 0) }))} />;
}

/** CA de la période, parts par spécialité et par format (C45). */
export async function OrigineCa(p: { ca: Promise<LigneCa[] | null>; specialites: Promise<LignePart[] | null>; formats: Promise<LignePart[] | null> }) {
  const [ca, specialites, formats] = await Promise.all([p.ca, p.specialites, p.formats]);
  const e = ca === null ? undefined : equipe(ca)[0];
  return (
    <Question id="t-ca" titre={TITRES['t-ca']}>
      {ca === null ? <NonLu quoi="CA non lu" /> : !e || e.nbTransactions === 0 ? <p className="vide">Aucune vente sur cette période.</p> : <Grand chiffre={formaterEuros(e.ca)}>de CA pour l’équipe sur la période</Grand>}
      <p className="note">Part du Direct DPC : pas encore disponible, la règle de calcul reste à choisir.</p>
      <div className="deux-parts">
        <Parts parts={specialites} dimension="specialite" />
        <Parts parts={formats} dimension="format" />
      </div>
      {([['specialite', specialites, 'Spécialité'], ['format', formats, 'Format']] as const).map(
        ([dimension, parts, nom]) =>
          parts !== null &&
          parts.length > 0 && (
            <Detail
              key={dimension}
              id={`d-${dimension}`}
              sujet={`par ${nom.toLowerCase()}`}
              titre={`CA par ${nom.toLowerCase()}`}
              colonnes={[nom, 'CA', 'Part', 'Ventes et désinscriptions']}
              rangees={parts.map((l) => rangee(l, `${l.type}-${l.valeur ?? ''}`, [nomPart(l, dimension), formaterEuros(l.ca), l.partPct === null ? '-' : pct(l.partPct), nombre(l.nbTransactions)]))}
            />
          ),
      )}
      <Calcul>
        <p>CA des ventes et des désinscriptions datées dans la période. Les cinq plus gros montants, puis toutes les autres valeurs ensemble. Le CA sans spécialité ou sans format est montré à part.</p>
        <p>Les parts sont arrondies : leur somme peut différer de {formaterDecimale('100.0')} % de quelques dixièmes.</p>
      </Calcul>
    </Question>
  );
}

export const LienDevis = () => (
  <Link href="/devis-clients" className="lien-carte">
    Tous les devis en attente et archivés
  </Link>
);
