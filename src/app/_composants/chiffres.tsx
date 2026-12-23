import type { ReactNode } from 'react';

import type { Avancement } from '@/lib/aujourdhui/lecteur';
import type { Comparaison } from '@/lib/ca/lecteur';
import { formaterDecimale, formaterEcartPct, formaterEuros, formaterJour } from '@/lib/format/affichage';
import type { Statut } from '@/lib/periodes/lecteur';

import { Icone } from './icones';

/* Chiffres communs à KPI du jour, Semaine, Mois et Historique. Affichage seul : la largeur d'une jauge est le pourcentage rendu par la base. */

const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

const TONS: Record<Statut, string> = { atteint: ' jauge-atteint', dans_le_rythme: '', un_peu_en_retard: ' jauge-retard', decroche: ' jauge-decroche', non_atteint: ' jauge-decroche' };

export function Jauge({ a, fine = false, statut = null, repere = 'repère de ce soir' }: { a: Pick<Avancement, 'atteintPct' | 'reperePct'>; fine?: boolean; statut?: Statut | null; repere?: string }) {
  if (a.atteintPct === null) return null;
  const position = a.reperePct === null ? '' : `, ${repere} : ${formaterDecimale(a.reperePct)} %`;
  return (
    <div className={`jauge${fine ? ' jauge-fine' : ''}${statut === null ? '' : TONS[statut]}`} role="img" aria-label={`${formaterDecimale(a.atteintPct)} % de l’objectif atteint${position}`}>
      <span className="jauge-plein" style={{ width: `${Math.min(100, Math.max(0, Number(a.atteintPct)))}%` }} />
      {a.reperePct !== null && <span className="jauge-repere" style={{ left: `${Number(a.reperePct)}%` }} />}
    </div>
  );
}

/** Écart en pourcentage, flèche et signe : jamais la couleur seule. */
export function EcartPct({ pct }: { pct: string }) {
  const n = Number(pct);
  return (
    <b className={n > 0 ? 'hausse' : n < 0 ? 'baisse' : undefined}>
      {n !== 0 && <Icone nom={n > 0 ? 'hausse' : 'baisse'} taille={12} trait={2.6} />}
      {formaterEcartPct(pct)}
    </b>
  );
}

/** Ligne de l'équipe dans une comparaison. */
export const totalEquipe = (c: Comparaison | null) => c?.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total') ?? null;

/**
 * Écart de l'équipe avec une période passée, ou la raison de son absence : jamais un pourcentage sur
 * une référence incomplète. `aPartirDu` : première période comparable, donnée par la base.
 */
export function Ecart({ comparaison: c, aPartirDu = null }: { comparaison: Comparaison | null; aPartirDu?: string | null }) {
  if (c === null) return <b className="attente">non lu</b>;
  const pct = totalEquipe(c)?.ecartPct ?? null;
  if (pct !== null) return <EcartPct pct={pct} />;
  if (c.motif === 'reference_non_couverte' && c.couverture !== null) {
    const debut = aPartirDu ?? `${Number(c.couverture.slice(0, 4)) + 1}${c.couverture.slice(4)}`;
    return <b className="attente">Disponible à partir de {MOIS_ANNEE.format(new Date(`${debut}T12:00:00Z`))}</b>;
  }
  if (c.motif === 'aucun_jour_ecoule') return <b className="attente">Après le premier jour ouvré terminé</b>;
  return <b className="attente">Pas de période comparable</b>;
}

export function Chiffre({ nom, children }: { nom: string; children: ReactNode }) {
  return (
    <div>
      <dt>{nom}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export const projection = (a: Pick<Avancement, 'projection' | 'projectionDisponibleLe'>) =>
  a.projection !== null ? formaterEuros(a.projection) : <span className="attente">{a.projectionDisponibleLe ? `À partir du ${formaterJour(a.projectionDisponibleLe)}` : 'Pas encore disponible'}</span>;
