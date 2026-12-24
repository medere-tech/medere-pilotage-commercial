import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { Etiquette, Icone } from '@/app/_composants/icones';
import { formaterEuros } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import type { IndicateurDecroche, LigneDecroche, MesureDecroche } from '@/lib/kpi/lecteur-kpi';

import { ICONES, jours, MOTS, nombre, NonLu, pct } from './commun';

/*
 * « Où ça décroche » (C43). Un tableau sur ordinateur, les seuls écarts nets sur téléphone. Le repère
 * est décidé par la base ; il porte toujours une flèche et des mots, jamais la couleur seule.
 */
const VIDE = '-';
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

type Colonne = { cle: IndicateurDecroche; titre: (mois: string) => string; contenu: (l: LigneDecroche) => ReactNode; court: (m: MesureDecroche) => string };

/** Contenu d'une case : les mots qui remplacent un chiffre absent, sinon le chiffre. */
function mesure(cle: IndicateurDecroche, afficher: (m: MesureDecroche, l: LigneDecroche) => ReactNode) {
  return function contenu(l: LigneDecroche): ReactNode {
    const m = l.mesures[cle];
    if (m.motif === 'sans_objet') return <span className="attente">Sans objet</span>;
    if (m.motif === 'pas_encore_disponible') return <span className="attente">Pas encore disponible</span>;
    if (m.motif === 'indisponible') return <span className="attente">Non disponible</span>;
    if (m.motif === 'sans_donnee') return <span className="attente">{SANS_DONNEE[cle] ?? VIDE}</span>;
    return afficher(m, l);
  };
}

const COLONNES: Colonne[] = [
  { cle: 'conversion', titre: () => 'Appels vers ventes', contenu: mesure('conversion', (m) => <Valeur m={m}>{pct(m.valeur!)}</Valeur>), court: (m) => `Appels vers ventes ${pct(m.valeur!)}` },
  { cle: 'signature', titre: () => 'Signature des devis', contenu: mesure('signature', (m) => <Valeur m={m}>{pct(m.valeur!)}</Valeur>), court: (m) => `Signature ${pct(m.valeur!)}` },
  { cle: 'delai_signature', titre: () => 'Délai de signature', contenu: mesure('delai_signature', (m) => <Valeur m={m}>{jours(m.valeur!)}</Valeur>), court: (m) => `Délai ${jours(m.valeur!)}` },
  {
    cle: 'devis_en_attente',
    titre: () => 'Devis en attente',
    contenu: mesure('devis_en_attente', (m) => (
      <>
        <Valeur m={m}>{nombre(m.nb!)}</Valeur>{' '}
        <small>{formaterEuros(m.montant!)}</small>{' '}
        {m.nbDetail! > 0 && <small>dont {nombre(m.nbDetail!)} à relancer</small>}
      </>
    )),
    court: (m) => `${nombre(m.nbDetail!)} sur ${nombre(m.nb!)} devis à relancer`,
  },
  {
    cle: 'clients_a_reinscrire',
    titre: () => 'Clients à réinscrire',
    contenu: mesure('clients_a_reinscrire', (m) => (
      <>
        <Valeur m={m}>{nombre(m.nb!)}</Valeur>{' '}
        <small>{pct(m.valeur!)} de ses clients</small>{' '}
        <small>{formaterEuros(m.montant!)}</small>
      </>
    )),
    court: (m) => `${nombre(m.nb!)} clients à réinscrire, ${pct(m.valeur!)}`,
  },
  {
    cle: 'clients_non_appeles',
    titre: () => 'Clients non appelés',
    contenu: mesure('clients_non_appeles', (m) => (
      <>
        <Valeur m={m}>{nombre(m.nb!)}</Valeur>{' '}
        <small>{pct(m.valeur!)} de ses clients</small>
      </>
    )),
    court: (m) => `${nombre(m.nb!)} clients non appelés, ${pct(m.valeur!)}`,
  },
  {
    cle: 'desinscriptions_montant',
    titre: () => 'Désinscriptions',
    contenu: mesure('desinscriptions_montant', (m, l) => {
      const n = l.mesures.desinscriptions_nombre;
      return (
        <>
          <Valeur m={m}>{pct(m.valeur!)}</Valeur>{' '}
          {n.valeur !== null && (
            <small>
              <Valeur m={n}>{`${pct(n.valeur)} en nombre`}</Valeur>
            </small>
          )}
        </>
      );
    }),
    court: (m) => `Désinscriptions ${pct(m.valeur!)}`,
  },
  { cle: 'jours_sans_vente', titre: () => 'Jours sans vente', contenu: (l) => l.mesures.jours_sans_vente.nb ?? VIDE, court: () => '' },
  {
    cle: 'variable_estime',
    titre: (mois) => `Variable estimé, ${mois}`,
    contenu: (l) => (l.mesures.variable_estime.montant === null ? VIDE : formaterEuros(l.mesures.variable_estime.montant)),
    court: () => '',
  },
];

const cle = (l: LigneDecroche) => l.commercialRecordId ?? l.bloc;
const nom = (l: LigneDecroche) => (l.ligne === 'total' ? 'Équipe' : (l.nom ?? 'Sans nom'));

function Rangee({ l }: { l: LigneDecroche }) {
  return (
    <tr className={l.ligne === 'total' ? 'ligne-total' : undefined}>
      <th scope="row">{nom(l)}</th>
      {COLONNES.map((c) => (
        <td key={c.cle}>{c.contenu(l)}</td>
      ))}
    </tr>
  );
}

function Chiffres({ l, mois }: { l: LigneDecroche; mois: string }) {
  return (
    <details>
      <summary>
        Tous les chiffres<span className="lecture"> de {nom(l)}</span>
      </summary>
      <dl className="lignes">
        {COLONNES.map((c) => (
          <div key={c.cle}>
            <dt>{c.titre(mois)}</dt>
            <dd>{c.contenu(l)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Telephone({ lignes, mois }: { lignes: LigneDecroche[]; mois: string }) {
  const personnes = lignes.filter((l) => l.ligne === 'commercial' && l.bloc === 'equipe');
  const ecarts = (l: LigneDecroche) => COLONNES.filter((c) => l.mesures[c.cle].repere !== null);
  const sans = personnes.filter((l) => ecarts(l).length === 0);
  return (
    <div className="cartes-telephone decroche-telephone">
      <ul>
        {personnes
          .filter((l) => ecarts(l).length > 0)
          .map((l) => (
            <li key={cle(l)}>
              <h3>{nom(l)}</h3>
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
              <Chiffres l={l} mois={mois} />
            </li>
          ))}
      </ul>
      {sans.length > 0 && <p className="note">Aucun écart net avec l’équipe : {sans.map(nom).join(', ')}.</p>}
      {[...sans, ...lignes.filter((l) => l.ligne === 'total'), ...lignes.filter((l) => l.ligne === 'commercial' && l.bloc !== 'equipe')].map((l) => (
        <div key={cle(l)} className="sans-ecart">
          <h3>{nom(l)}</h3>
          <Chiffres l={l} mois={mois} />
        </div>
      ))}
    </div>
  );
}

const Tete = ({ legende }: { legende: boolean }) => (
  <div className="carte-tete">
    <div>
      <h2 id="t-decroche">Où ça décroche</h2>
      <p className="note">Une ligne par personne, un repère seulement quand l’écart avec l’équipe est net.</p>
    </div>
    {legende && (
      <p className="legende-ecarts">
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

export async function Decroche({ lecture, mois }: { lecture: Promise<LigneDecroche[] | null>; mois: string }) {
  const lignes = await lecture;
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
  const provisoire = lignes.some((l) => l.mesures.desinscriptions_montant.motif === 'provisoire');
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
                  {c.titre(mois)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.filter((l) => l.bloc === 'equipe' && l.ligne === 'commercial').map((l) => <Rangee key={cle(l)} l={l} />)}
            {lignes.filter((l) => l.ligne === 'total').map((l) => <Rangee key={cle(l)} l={l} />)}
          </tbody>
          {freelances.length > 0 && (
            <tbody>
              <tr>
                <th scope="rowgroup" colSpan={COLONNES.length + 1} className="groupe">
                  Freelances, sans comparaison avec l’équipe
                </th>
              </tr>
              {freelances.map((l) => (
                <Rangee key={cle(l)} l={l} />
              ))}
            </tbody>
          )}
        </table>
      </div>
      <Telephone lignes={lignes} mois={mois} />
      <div className="notes">
        <p>CA par heure au téléphone : pas encore disponible, la règle de calcul reste à choisir.</p>
        {raisons.map((r) => (
          <p key={r}>Non disponible : {motifLisible(r)}.</p>
        ))}
        {provisoire && <p>Désinscriptions provisoires : aucun repère tant que des ventes de la période sont trop récentes.</p>}
        <Calcul>
          <p>Un repère apparaît quand le chiffre d’une personne est nettement moins bon ou meilleur que celui de l’équipe, avec assez de contacts, de clients ou de devis pour comparer. L’écart et ces minimums se changent dans la page Réglages.</p>
          <p>Devis en attente : la comparaison porte sur la part à relancer. Clients : elle porte sur la part de ses clients, pas sur leur nombre.</p>
          <p>Clients non appelés : sans appel depuis trop longtemps, ou jamais appelés. Un client sans numéro lisible n’est pas compté.</p>
          <p>Devis en attente, clients et jours sans vente : situation d’aujourd’hui, quelle que soit la période. Les absences et les journées spéciales ne comptent pas dans les jours sans vente.</p>
          <p>Variable estimé : une part du CA net du mois de {mois}, qui peut encore baisser si des désinscriptions arrivent.</p>
        </Calcul>
      </div>
    </section>
  );
}
