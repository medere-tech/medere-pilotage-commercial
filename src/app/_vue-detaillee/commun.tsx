import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

import { Icone, type NomIcone } from '@/app/_composants/icones';
import { formaterDecimale } from '@/lib/format/affichage';

/* Pièces communes de la Vue détaillée (maquette Analyse). Affichage seul : chaque chiffre vient de la base. */

export const jours = (v: string): string => `${formaterDecimale(v)} ${Number(v) < 2 ? 'jour' : 'jours'}`;

export type Personne = { ligne: string; bloc: string; nom: string | null; commercialRecordId: string | null };

/** Lignes de l'équipe entière dans la réponse d'une fonction. */
export const equipe = <T extends Personne>(lignes: readonly T[]): T[] => lignes.filter((l) => l.bloc === 'equipe' && l.ligne === 'total');

export const ICONES = { moins_bon: 'baisse', meilleur: 'hausse' } as const satisfies Record<string, NomIcone>;
export const MOTS = { moins_bon: 'moins bon que l’équipe', meilleur: 'meilleur que l’équipe' } as const;

export const NonLu = ({ quoi = 'Chiffres non lus' }: { quoi?: string }) => <p role="alert">{quoi} : la base n’a pas répondu.</p>;

/** Une question de la maquette sur ordinateur : son titre, son grand chiffre, ce qui l'explique. */
export function Question({ id, titre, partout = false, children }: { id: string; titre: string; partout?: boolean; children: ReactNode }) {
  return (
    <section className={`carte question${partout ? '' : ' hors-telephone'}`} aria-labelledby={id}>
      <h2 id={id}>{titre}</h2>
      {children}
    </section>
  );
}

/** La même question sur téléphone : une carte repliable, le chiffre à droite du titre. */
export function Volet({ titre, chiffre, ouvert = false, children }: { titre: string; chiffre: ReactNode; ouvert?: boolean; children: ReactNode }) {
  return (
    <details className="carte volet hors-ordinateur" open={ouvert}>
      <summary>
        <h2>{titre}</h2>
        <b>{chiffre}</b>
        <Icone nom="bas" taille={18} />
      </summary>
      <div>{children}</div>
    </details>
  );
}

export function Grand({ chiffre, children }: { chiffre: string; children: ReactNode }) {
  return (
    <p className="grand-question">
      <strong>{chiffre}</strong> <span>{children}</span>
    </p>
  );
}

export type Barre = { nom: string; valeur: string; taille: number; ton?: string };

/** Barres comparées à la plus grande. Le chiffre est toujours écrit : la barre est décorative. */
export function Barres({ barres, titre, classe = '' }: { barres: readonly Barre[]; titre?: string; classe?: string }) {
  const max = Math.max(...barres.map((b) => b.taille), 0);
  return (
    <div className={`barres ${classe}`.trim()}>
      {titre !== undefined && <h3>{titre}</h3>}
      <dl>
        {barres.map((b) => (
          <div key={b.nom}>
            <dt>{b.nom}</dt>
            <dd>
              <span className="barre-fond" aria-hidden="true">
                <span className={b.ton} style={{ width: `${max > 0 ? Math.max(0, (b.taille / max) * 100) : 0}%` }} />
              </span>
              <b>{b.valeur}</b>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Une ligne « libellé, chiffre » sous un filet. */
export const Ligne = ({ nom, children }: { nom: ReactNode; children: ReactNode }) => (
  <div>
    <dt>{nom}</dt>
    <dd>{children}</dd>
  </div>
);

/** État « vide » de la maquette : une période sans aucun jour ouvré, ni appel, ni vente, ni devis. */
export function PeriodeVide({ raison, retour }: { raison: string; retour: ComponentProps<typeof Link>['href'] }) {
  return (
    <section className="carte periode-vide" aria-labelledby="t-vide">
      <span className="rond" aria-hidden="true">
        <Icone nom="analyse" taille={26} />
      </span>
      <h2 id="t-vide">Aucune donnée sur cette période.</h2>
      <p>{raison} : ni appel, ni vente, ni devis. Choisissez une période qui contient au moins un jour ouvré.</p>
      <Link href={retour} className="bouton bouton-fort">
        Revenir à 90 jours
      </Link>
    </section>
  );
}
