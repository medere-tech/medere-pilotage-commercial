import Link from 'next/link';
import type { ReactNode } from 'react';

import { BandeauFraicheur, enRetard } from '@/app/_aujourdhui/fraicheur';
import type { Fraicheur } from '@/lib/aujourdhui/lecteur';

import { AlertesDuJour } from './alertes-du-jour';
import { Selon } from './chiffres';
import { Icone } from './icones';
import { titreEcran } from './menu';

type Props = {
  titre: string;
  precision: string | null;
  /** Version courte, si la ligne est longue. */
  precisionTelephone?: string;
  fraicheur: Fraicheur[] | null;
  /** Téléphone : écran ouvert depuis la page Plus, donc sans onglet dans la barre du bas. */
  retour?: '/plus' | null;
  /** Téléphone : heures de mise à jour en tête. Sinon, dans « Détail des mises à jour ». Un retard s'affiche toujours. */
  fraicheurTelephone?: boolean;
  /** Aucune donnée lue : « Hors ligne » (maquette E_Erreur). */
  horsLigne?: boolean;
  /** Choix propres à l'écran, à la place des heures de mise à jour (maquette Fiche) : elles sont alors en bas de page. */
  choix?: ReactNode;
};

/** En-tête d'un écran : titre, précision, alertes sur téléphone, heures de mise à jour. */
export function TetePage({ titre, precision, precisionTelephone, fraicheur, retour = null, fraicheurTelephone = true, horsLigne = false, choix }: Props) {
  return (
    <header className={retour === null ? 'page-tete' : 'page-tete avec-retour'}>
      {retour !== null && (
        <Link className="retour hors-ordinateur" href={retour}>
          <Icone nom="gauche" taille={22} />
          <span className="lecture">Retour</span>
        </Link>
      )}
      <div>
        <h1>{titre}</h1>
        {precision !== null && <p>{precisionTelephone === undefined ? precision : <Selon ordinateur={precision} telephone={precisionTelephone} />}</p>}
      </div>
      <Link href="/alertes" className="cloche hors-ordinateur">
        <Icone nom="cloche" taille={22} />
        <span className="lecture">{titreEcran('alertes')}</span>
        <AlertesDuJour />
      </Link>
      {choix !== undefined ? (
        choix
      ) : horsLigne || fraicheurTelephone || enRetard(fraicheur ?? []) !== null || fraicheur === null ? (
        <BandeauFraicheur fraicheur={fraicheur} horsLigne={horsLigne} />
      ) : (
        <div className="hors-telephone">
          <BandeauFraicheur fraicheur={fraicheur} horsLigne={horsLigne} />
        </div>
      )}
    </header>
  );
}
