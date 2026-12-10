import Link from 'next/link';

/** En-tête commun : nom de l'outil et accès aux deux écrans du CA. */
export function EnTete({ actif }: { actif: 'jour' | 'semaine' }) {
  return (
    <header className="entete">
      <p className="marque">Pilotage commercial</p>
      <nav aria-label="Écrans">
        <ul>
          <li>
            <Link href="/" aria-current={actif === 'jour' ? 'page' : undefined}>
              Jour
            </Link>
          </li>
          <li>
            <Link href="/semaine" aria-current={actif === 'semaine' ? 'page' : undefined}>
              Semaine
            </Link>
          </li>
        </ul>
      </nav>
    </header>
  );
}

/**
 * Navigation dans le temps : période précédente et suivante, retour à aujourd'hui,
 * et choix d'un jour. Le formulaire n'envoie qu'un paramètre « jour » dans l'adresse.
 */
export function NavigationPeriode(props: {
  chemin: '/' | '/semaine';
  jourChoisi: string;
  precedent: { jour: string; libelle: string };
  suivant: { jour: string; libelle: string };
  libelleChoix: string;
}) {
  const { chemin, jourChoisi, precedent, suivant, libelleChoix } = props;
  return (
    <nav className="navigation-periode" aria-label="Choix de la période">
      <Link href={{ pathname: chemin, query: { jour: precedent.jour } }}>{precedent.libelle}</Link>
      <Link href={{ pathname: chemin, query: { jour: suivant.jour } }}>{suivant.libelle}</Link>
      <Link href={chemin}>Aujourd’hui</Link>
      <form action={chemin} method="get">
        <label htmlFor="jour">{libelleChoix}</label>
        <input id="jour" name="jour" type="date" defaultValue={jourChoisi} required />
        <button type="submit">Afficher</button>
      </form>
    </nav>
  );
}
