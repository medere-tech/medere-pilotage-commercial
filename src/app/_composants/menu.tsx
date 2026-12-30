import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';

import logo from '@/app/_marque/logo-medere.png';
import { deconnexionAction } from '@/app/connexion/actions';

import { Icone, type NomIcone } from './icones';
import { LienPrecharge } from './lien-precharge';

/**
 * Écrans du menu, dans l'ordre de la maquette ; noms des titres du brief, mot pour mot. Les titres de
 * page lisent la même liste (titreEcran). Sur téléphone, seuls ceux marqués `barre` tiennent dans
 * la barre du bas ; les autres se trouvent dans la page Plus, qui n'existe que là.
 */
export const ECRANS = [
  { cle: 'jour', chemin: '/', libelle: 'KPI du jour', icone: 'soleil', barre: true },
  { cle: 'semaine', chemin: '/semaine', libelle: 'Semaine en cours', icone: 'semaine', barre: true },
  { cle: 'mois', chemin: '/mois', libelle: 'Mois en cours', icone: 'mois', barre: true },
  { cle: 'historique', chemin: '/historique', libelle: 'Historique', icone: 'historique', barre: false },
  { cle: 'kpi', chemin: '/kpi', libelle: 'Vue détaillée', icone: 'analyse', barre: true },
  { cle: 'commerciaux', chemin: '/commerciaux', libelle: 'Commerciaux', icone: 'personne', barre: false },
  { cle: 'devis-clients', chemin: '/devis-clients', libelle: 'Devis', icone: 'devis', barre: false },
  { cle: 'alertes', chemin: '/alertes', libelle: 'Alertes', icone: 'cloche', barre: false },
  { cle: 'reglages', chemin: '/reglages', libelle: 'Réglages', icone: 'reglages', barre: false },
] as const satisfies readonly { cle: string; chemin: string; libelle: string; icone: NomIcone; barre: boolean }[];

export type CleEcran = (typeof ECRANS)[number]['cle'] | 'plus';

/** Titre de la page : le nom de son onglet. */
export function titreEcran(cle: (typeof ECRANS)[number]['cle']): string {
  return ECRANS.find((e) => e.cle === cle)!.libelle;
}

/** Logo : le nom de la marque est dans l'image, l'outil est écrit à côté. */
export function Marque() {
  return (
    <p className="marque">
      <Image src={logo} alt="Médéré" width={136} height={26} unoptimized priority />
      <span>Pilotage commercial</span>
    </p>
  );
}

/**
 * Ordre dans lequel les autres vues se préparent d'avance. Null : pas de préparation, ni pour la vue affichée,
 * ni pour Réglages, dont les valeurs doivent être celles de la base au moment de les modifier.
 */
export function rangDePreparation(cle: (typeof ECRANS)[number]['cle'], actif: CleEcran | null): number | null {
  if (cle === actif || cle === 'reglages') return null;
  return ECRANS.filter((e) => e.cle !== actif && e.cle !== 'reglages').findIndex((e) => e.cle === cle);
}

/** Menu commun, sans aucune lecture de données : colonne à gauche sur ordinateur, barre en bas sur téléphone. */
export function Menu({ actif, alertes = null }: { actif: CleEcran | null; alertes?: ReactNode }) {
  const dansPlus = actif === 'plus' || ECRANS.some((e) => e.cle === actif && !e.barre);
  return (
    <header className="menu">
      <Marque />
      <nav aria-label="Navigation principale">
        <ul>
          {ECRANS.map((e) => (
            <li key={e.cle} className={[e.barre ? '' : 'hors-telephone', e.cle === 'kpi' ? 'separe' : ''].join(' ').trim() || undefined}>
              <LienPrecharge href={e.chemin} rang={rangDePreparation(e.cle, actif)} aria-current={actif === e.cle ? 'page' : undefined}>
                <Icone nom={e.icone} />
                <span>{e.libelle}</span>
                {e.cle === 'alertes' && alertes}
              </LienPrecharge>
            </li>
          ))}
          <li className="hors-ordinateur">
            <Link href="/plus" aria-current={actif === 'plus' ? 'page' : dansPlus ? 'true' : undefined}>
              <Icone nom="plus" trait={3} />
              <span>Plus</span>
            </Link>
          </li>
        </ul>
      </nav>
      <div className="menu-pied">
        <p>Outil réservé à la direction commerciale</p>
        <Deconnexion />
      </div>
    </header>
  );
}

export function Deconnexion() {
  return (
    <form action={deconnexionAction}>
      <button type="submit" className="deconnexion">
        Se déconnecter
      </button>
    </form>
  );
}
