import Link from 'next/link';
import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { PasEncore, Selon } from '@/app/_composants/chiffres';
import { Etiquette, Icone } from '@/app/_composants/icones';
import { formaterDecimale, formaterEurosRonds, formaterNombre, formaterPct, formaterPctRond } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import { enumerer, nomsCourts } from '@/lib/format/noms';
import type { IndicateurDecroche, LigneDecroche, MesureDecroche } from '@/lib/kpi/lecteur-kpi';

import { ICONES, MOTS, NonLu } from './commun';

/*
 * « Où ça décroche » (C43). Un tableau sur ordinateur, les seuls écarts nets sur téléphone. Le repère
 * est décidé par la base ; il porte toujours une flèche et des mots, jamais la couleur seule.
 */
/** Ce qu'on écrit quand il n'y a rien à mesurer. */
const SANS_DONNEE: Partial<Record<IndicateurDecroche, string>> = {
  conversion: 'Aucun contact',
  signature: 'Aucun devis',
  delai_signature: 'Aucun signé',
  devis_en_attente: '0',
  clients_a_reinscrire: 'Aucun client',
  clients_non_appeles: 'Aucun client',
  desinscriptions_montant: 'Aucun inscrit',
};
const enJours = (v: string) => `${formaterDecimale(v)}\u00a0j`;

function Valeur({ m, children }: { m: MesureDecroche; children: string }) {
  if (m.repere === null) return <span>{children}</span>;
  return (
    <span className={`ecart-net ecart-${m.repere}`}>
      <Icone nom={ICONES[m.repere]} taille={12} trait={2.6} />
      {children}
      <span className="lecture"> {MOTS[m.repere]}</span>
    </span>
  );
}

/** Ce que les titres du tableau tirent de la base : année des clients, délai sans appel, mois du variable. */
export type Reperes = { mois: string; annee: number | null; joursSansAppel: string | null };
type Colonne = { cle: IndicateurDecroche; titre: (r: Reperes) => string; contenu: (l: LigneDecroche) => ReactNode; court: (m: MesureDecroche) => string };

/** Contenu d'une case : les mots qui remplacent un chiffre absent, sinon le chiffre. */
function mesure(cle: IndicateurDecroche, afficher: (m: MesureDecroche, l: LigneDecroche) => ReactNode) {
  return function contenu(l: LigneDecroche): ReactNode {
    const m = l.mesures[cle];
    if (m.motif === 'sans_objet') return <span className="attente">Sans objet</span>;
    if (m.motif === 'pas_encore_disponible') return <PasEncore>Pas encore disponible</PasEncore>;
    if (m.motif === 'indisponible') return <span className="attente">Non disponible</span>;
    if (m.motif === 'sans_donnee') return <span className="attente">{SANS_DONNEE[cle] ?? ''}</span>;
    return afficher(m, l);
  };
}

/** Colonnes de la maquette, dans son ordre. */
const COLONNES: Colonne[] = [
  { cle: 'conversion', titre: () => 'Appels vers ventes', contenu: mesure('conversion', (m) => <Valeur m={m}>{formaterPct(m.valeur!)}</Valeur>), court: (m) => `Conversion ${formaterPct(m.valeur!)}` },
  { cle: 'signature', titre: () => 'Signature des devis', contenu: mesure('signature', (m) => <Valeur m={m}>{formaterPctRond(m.valeur!)}</Valeur>), court: (m) => `Signature ${formaterPctRond(m.valeur!)}` },
  { cle: 'delai_signature', titre: () => 'Délai de signature', contenu: mesure('delai_signature', (m) => <Valeur m={m}>{enJours(m.valeur!)}</Valeur>), court: (m) => `Délai ${enJours(m.valeur!)}` },
  {
    cle: 'devis_en_attente',
    titre: () => 'Devis en attente',
    contenu: mesure('devis_en_attente', (m) => (
      <>
        <Valeur m={m}>{formaterNombre(m.nb!)}</Valeur> <small>{m.nbDetail! > 0 ? `dont ${formaterNombre(m.nbDetail!)} en retard` : formaterEurosRonds(m.montant!)}</small>
      </>
    )),
    court: (m) => `${formaterNombre(m.nbDetail!)} devis en retard sur ${formaterNombre(m.nb!)}`,
  },
  { cle: 'ca_par_heure', titre: () => 'CA par heure au téléphone', contenu: mesure('ca_par_heure', () => null), court: () => '' },
  {
    cle: 'clients_a_reinscrire',
    titre: ({ annee }) => (annee === null ? 'Clients non réinscrits' : `Clients ${annee} non réinscrits`),
    contenu: mesure('clients_a_reinscrire', (m) => (
      <>
        <Valeur m={m}>{formaterNombre(m.nb!)}</Valeur> <small>{formaterEurosRonds(m.montant!)}</small>
      </>
    )),
    court: (m) => `${formaterNombre(m.nb!)} clients à réinscrire`,
  },
  {
    cle: 'clients_non_appeles',
    titre: ({ joursSansAppel }) => (joursSansAppel === null ? 'Clients non appelés' : `Non appelés depuis ${joursSansAppel} j`),
    contenu: mesure('clients_non_appeles', (m) => <Valeur m={m}>{formaterNombre(m.nb!)}</Valeur>),
    court: (m) => `${formaterNombre(m.nb!)} clients non appelés`,
  },
  {
    cle: 'desinscriptions_montant',
    titre: () => 'Désinscriptions',
    contenu: mesure('desinscriptions_montant', (m, l) => {
      const n = l.mesures.desinscriptions_nombre;
      return (
        <>
          <Valeur m={m}>{formaterPct(m.valeur!)}</Valeur>{' '}
          {n.valeur !== null && (
            <small>
              <Valeur m={n}>{`${formaterPct(n.valeur)} en nb`}</Valeur>
            </small>
          )}
        </>
      );
    }),
    court: (m) => `Désinscriptions ${formaterPct(m.valeur!)}`,
  },
  { cle: 'jours_sans_vente', titre: () => 'Jours sans vente', contenu: (l) => (l.mesures.jours_sans_vente.nb === null ? '' : formaterNombre(l.mesures.jours_sans_vente.nb)), court: () => '' },
  {
    cle: 'variable_estime',
    titre: ({ mois }) => `Variable estimé, ${mois}`,
    contenu: (l) => (l.mesures.variable_estime.montant === null ? '' : formaterEurosRonds(l.mesures.variable_estime.montant)),
    court: () => '',
  },
];

const cle = (l: LigneDecroche) => l.commercialRecordId ?? l.bloc;
const nom = (l: LigneDecroche) => (l.ligne === 'total' ? 'Équipe' : (l.nom ?? 'Sans nom'));

/** Le nom mène à la fiche de la personne, sur la même période. */
function NomPersonne({ l, champs }: { l: LigneDecroche; champs: Record<string, string> }) {
  if (l.commercialRecordId === null) return nom(l);
  return (
    <Link href={{ pathname: '/commerciaux', query: { commercial: l.commercialRecordId, ...champs } }} className="lien-personne">
      {nom(l)}
    </Link>
  );
}

/** Un groupe de lignes. Une colonne pas encore disponible pour tout le groupe n'est dite qu'une fois, sur toute sa hauteur. */
function Rangees({ lignes, champs }: { lignes: LigneDecroche[]; champs: Record<string, string> }) {
  const fusionnees = new Set(COLONNES.filter((c) => lignes.length > 0 && lignes.every((l) => ['pas_encore_disponible', 'sans_objet'].includes(l.mesures[c.cle].motif ?? '')) && lignes.some((l) => l.mesures[c.cle].motif === 'pas_encore_disponible')).map((c) => c.cle));
  return lignes.map((l, i) => (
    <tr key={cle(l)} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
      <th scope="row">
        <NomPersonne l={l} champs={champs} />
      </th>
      {COLONNES.map((c) =>
        !fusionnees.has(c.cle) ? (
          <td key={c.cle}>{c.contenu(l)}</td>
        ) : (
          i === 0 && (
            <td key={c.cle} className="indisponible" rowSpan={lignes.length}>
              <PasEncore>Pas encore disponible</PasEncore>
            </td>
          )
        ),
      )}
    </tr>
  ));
}

function Telephone({ lignes, champs }: { lignes: LigneDecroche[]; champs: Record<string, string> }) {
  const personnes = lignes.filter((l) => l.ligne === 'commercial' && l.bloc === 'equipe');
  const ecarts = (l: LigneDecroche) => COLONNES.filter((c) => l.mesures[c.cle].repere !== null);
  const sans = personnes.filter((l) => ecarts(l).length === 0);
  const court = nomsCourts(personnes.map((l) => l.nom));
  return (
    <div className="cartes-telephone decroche-telephone">
      <ul>
        {personnes
          .filter((l) => ecarts(l).length > 0)
          .map((l) => (
            <li key={cle(l)}>
              <h3>
                <NomPersonne l={l} champs={champs} />
              </h3>
              <ul>
                {ecarts(l).map((c) => {
                  const repere = l.mesures[c.cle].repere!;
                  return (
                    <li key={c.cle}>
                      <Etiquette ton={repere === 'moins_bon' ? 'erreur' : 'succes'} icone={ICONES[repere]}>
                        {c.court(l.mesures[c.cle])}
                      </Etiquette>
                      <span className="lecture"> {MOTS[repere]}</span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
      </ul>
      {sans.length > 0 && <p className="note">{enumerer(sans.map((l) => court(nom(l))))} : dans la moyenne de l’équipe</p>}
    </div>
  );
}

const Tete = ({ legende }: { legende: boolean }) => (
  <div className="carte-tete">
    <div>
      <h2 id="t-decroche">Où ça décroche</h2>
      <p className="note">
        <Selon ordinateur="Une ligne par personne, un repère seulement quand l’écart avec l’équipe est net." telephone="Seuls les écarts nets avec l’équipe s’affichent" />
      </p>
    </div>
    {legende && (
      <p className="legende-ecarts hors-telephone">
        <span className="baisse">
          <Icone nom="baisse" taille={12} trait={2.6} />
          moins bon que l’équipe
        </span>
        <span className="hausse">
          <Icone nom="hausse" taille={12} trait={2.6} />
          meilleur que l’équipe
        </span>
      </p>
    )}
  </div>
);

export function DecrocheAttente() {
  return (
    <section className="carte carte-journee" aria-labelledby="t-decroche">
      <Tete legende={false} />
      <p className="attente-lecture" role="status">
        Comparaison de chaque personne avec l’équipe : quelques secondes.
      </p>
      <div className="squelette squelette-decroche" aria-hidden="true" />
    </section>
  );
}

export async function Decroche({ lecture, mois, annee, joursSansAppel, champs }: { champs: Record<string, string>; lecture: Promise<LigneDecroche[] | null>; mois: string; annee: Promise<number | null>; joursSansAppel: Promise<string | null> }) {
  const [lignes, a, delai] = await Promise.all([lecture, annee, joursSansAppel]);
  const reperes: Reperes = { mois, annee: a, joursSansAppel: delai };
  if (lignes === null) {
    return (
      <section className="carte carte-journee" aria-labelledby="t-decroche">
        <Tete legende={false} />
        <div className="notes">
          <NonLu quoi="Comparaison non lue" />
        </div>
      </section>
    );
  }
  const freelances = lignes.filter((l) => l.bloc === 'freelances');
  // Pourquoi un chiffre manque : dit une seule fois, sous le tableau.
  const raisons = [...new Set(lignes.flatMap((l) => Object.values(l.mesures).map((m) => m.detailMotif)).filter((r): r is string => r !== null))];
  return (
    <section className="carte carte-journee" aria-labelledby="t-decroche">
      <Tete legende />
      <div className="defilement tableau-large" role="region" aria-labelledby="t-decroche" tabIndex={0}>
        <table className="tableau-decroche">
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              {COLONNES.map((c) => (
                <th key={c.cle} scope="col">
                  {c.titre(reperes)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <Rangees lignes={lignes.filter((l) => l.bloc === 'equipe' && l.ligne === 'commercial')} champs={champs} />
          </tbody>
          <tbody>
            <Rangees lignes={lignes.filter((l) => l.ligne === 'total')} champs={champs} />
          </tbody>
          {freelances.length > 0 && (
            <tbody>
              <tr>
                <th scope="rowgroup" colSpan={COLONNES.length + 1} className="groupe">
                  Freelances, sans comparaison avec l’équipe
                </th>
              </tr>
              <Rangees lignes={freelances} champs={champs} />
            </tbody>
          )}
        </table>
      </div>
      <Telephone lignes={lignes} champs={champs} />
      <div className="notes">
        {raisons.map((r) => (
          <p key={r}>Non disponible : {motifLisible(r)}.</p>
        ))}
        <Calcul>
          <p>Un repère apparaît quand le chiffre d’une personne est nettement moins bon ou meilleur que celui de l’équipe, avec assez de contacts, de clients ou de devis pour comparer. L’écart et ces minimums se changent dans la page Réglages.</p>
          <p>Devis en attente : la comparaison porte sur la part en retard. Clients : elle porte sur la part de ses clients, pas sur leur nombre.</p>
          <p>Clients non appelés : sans appel depuis trop longtemps, ou jamais appelés. Un client sans numéro lisible n’est pas compté.</p>
          <p>Devis en attente, clients et jours sans vente : situation d’aujourd’hui, quelle que soit la période. Les absences et les journées spéciales ne comptent pas dans les jours sans vente.</p>
          <p>CA par heure au téléphone : la règle de calcul reste à choisir. Désinscriptions : aucun repère tant que des ventes de la période sont trop récentes.</p>
          <p>Variable estimé : une part du CA net du mois de {mois}, qui peut encore baisser si des désinscriptions arrivent.</p>
        </Calcul>
      </div>
    </section>
  );
}
