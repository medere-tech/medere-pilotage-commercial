import type { ReactNode } from 'react';

import type { NomIcone } from '@/app/_composants/icones';
import { formaterDecimale } from '@/lib/format/affichage';

/* Pièces communes de la Vue détaillée (lot 9.3.1b). Affichage seul : chaque chiffre vient de la base. */

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const nombre = (n: number): string => NOMBRE.format(n);
export const pct = (v: string): string => `${formaterDecimale(v)}\u00a0%`;
export const jours = (v: string): string => `${formaterDecimale(v)} ${Number(v) < 2 ? 'jour' : 'jours'}`;

export const BLOCS: Record<string, string> = { equipe: 'Équipe', freelances: 'Freelances', non_attribue: 'Non attribué', non_rattache: 'Sans commercial', en_attente: 'En attente', total: 'Total' };
/** « Total équipe », « Total non attribué », « Total général ». */
const libelleTotal = (bloc: string) => (bloc === 'total' ? 'Total général' : `Total ${(BLOCS[bloc] ?? bloc).toLowerCase()}`);
export type Personne = { ligne: string; bloc: string; nom: string | null; commercialRecordId: string | null };
export const libelle = (l: Personne) => (l.ligne === 'commercial' ? (l.nom ?? 'Sans nom') : libelleTotal(l.bloc));

/** Ligne de l'équipe entière dans la réponse d'une fonction. */
export const equipe = <T extends Personne>(lignes: readonly T[]): T[] => lignes.filter((l) => l.bloc === 'equipe' && l.ligne === 'total');

export const ICONES = { moins_bon: 'baisse', meilleur: 'hausse' } as const satisfies Record<string, NomIcone>;
export const MOTS = { moins_bon: 'moins bon que l’équipe', meilleur: 'meilleur que l’équipe' } as const;

export const NonLu = ({ quoi = 'Chiffres non lus' }: { quoi?: string }) => <p role="alert">{quoi} : la base n’a pas répondu.</p>;

/** Une question de la maquette : son titre, son grand chiffre, ce qui l'explique. */
export function Question({ id, titre, children }: { id: string; titre: string; children: ReactNode }) {
  return (
    <section className="carte question" aria-labelledby={id}>
      <h2 id={id}>{titre}</h2>
      {children}
    </section>
  );
}

export function Grand({ chiffre, children }: { chiffre: string; children: ReactNode }) {
  return (
    <p className="grand moyen">
      <strong>{chiffre}</strong> {children}
    </p>
  );
}

export type Barre = { nom: string; valeur: string; taille: number; ton?: 'alerte' | 'erreur' };

/** Barres comparées à la plus grande. Le chiffre est toujours écrit : la barre est décorative. */
export function Barres({ barres, titre }: { barres: readonly Barre[]; titre?: string }) {
  const max = Math.max(...barres.map((b) => b.taille), 0);
  return (
    <div className="barres">
      {titre !== undefined && <h3>{titre}</h3>}
      <dl>
        {barres.map((b) => (
          <div key={b.nom}>
            <dt>{b.nom}</dt>
            <dd>
              <span className="barre-fond" aria-hidden="true">
                <span className={b.ton ? `barre-${b.ton}` : undefined} style={{ width: `${max > 0 ? Math.max(0, (b.taille / max) * 100) : 0}%` }} />
              </span>
              <b>{b.valeur}</b>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export type Rangee = { cle: string; titre: string; total: boolean; cellules: ReactNode[] };

/** Tableau « par commercial » replié sous une question. */
export function Detail({ id, titre, colonnes, rangees, sujet }: { id: string; titre: string; colonnes: string[]; rangees: Rangee[]; sujet?: string }) {
  return (
    <details className="detail-question">
      <summary>Détail par commercial{sujet !== undefined && `, ${sujet}`}</summary>
      <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
        <table>
          <caption id={id}>{titre}</caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              {colonnes.map((c) => (
                <th key={c} scope="col" className="nombre">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rangees.map((r) => (
              <tr key={r.cle} className={r.total ? 'ligne-total' : undefined}>
                <th scope="row">{r.titre}</th>
                {r.cellules.map((c, i) => (
                  <td key={i} className="nombre">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export const rangee = (l: Personne, suffixe: string, cellules: ReactNode[]): Rangee => ({ cle: `${l.commercialRecordId ?? l.bloc}-${l.ligne}-${suffixe}`, titre: libelle(l), total: l.ligne === 'total', cellules });
