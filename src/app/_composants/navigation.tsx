import Link from 'next/link';

const ECRANS = [
  { cle: 'jour', chemin: '/', libelle: 'Jour' },
  { cle: 'semaine', chemin: '/semaine', libelle: 'Semaine' },
  { cle: 'mois', chemin: '/mois', libelle: 'Mois' },
  { cle: 'historique', chemin: '/historique', libelle: 'Historique' },
  { cle: 'devis-clients', chemin: '/devis-clients', libelle: 'Devis et clients' },
  { cle: 'kpi', chemin: '/kpi', libelle: 'Vue détaillée' },
  { cle: 'alertes', chemin: '/alertes', libelle: 'Alertes' },
] as const;

/** En-tête commun : nom de l'outil et accès aux écrans. */
export function EnTete({ actif }: { actif: (typeof ECRANS)[number]['cle'] }) {
  return (
    <header className="entete">
      <p className="marque">Pilotage commercial</p>
      <nav aria-label="Écrans">
        <ul>
          {ECRANS.map((e) => (
            <li key={e.cle}>
              <Link href={e.chemin} aria-current={actif === e.cle ? 'page' : undefined}>
                {e.libelle}
              </Link>
            </li>
          ))}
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
  chemin: '/' | '/semaine' | '/mois';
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
