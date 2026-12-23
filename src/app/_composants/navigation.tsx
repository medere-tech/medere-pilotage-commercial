import Link from 'next/link';

import { AlertesDuJour } from './alertes-du-jour';
import { Menu, type CleEcran } from './menu';

/** Menu d'une page protégée : celui de la maquette, avec le nombre d'alertes du jour. */
export function EnTete({ actif }: { actif: CleEcran }) {
  return <Menu actif={actif} alertes={<AlertesDuJour />} />;
}

/**
 * Navigation dans le temps : période précédente et suivante, retour à aujourd'hui,
 * et choix d'un jour. Le formulaire n'envoie qu'un paramètre « jour » dans l'adresse.
 */
export function NavigationPeriode(props: {
  chemin: '/' | '/semaine' | '/mois';
  jourChoisi: string;
  precedent: { jour: string; libelle: string };
  suivant: { jour: string; libelle: string } | null;
  libelleChoix: string;
}) {
  const { chemin, jourChoisi, precedent, suivant, libelleChoix } = props;
  return (
    <nav className="navigation-periode" aria-label="Choix de la période">
      <Link href={{ pathname: chemin, query: { jour: precedent.jour } }}>{precedent.libelle}</Link>
      {suivant && <Link href={{ pathname: chemin, query: { jour: suivant.jour } }}>{suivant.libelle}</Link>}
      <Link href={chemin}>Aujourd’hui</Link>
      <form action={chemin} method="get">
        <label htmlFor="jour">{libelleChoix}</label>
        <input id="jour" name="jour" type="date" defaultValue={jourChoisi} required />
        <button type="submit">Afficher</button>
      </form>
    </nav>
  );
}
