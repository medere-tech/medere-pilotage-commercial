import { Marque } from '@/app/_composants/menu';
import { FormulairesConnexion } from './formulaires';

export const dynamic = 'force-dynamic';

const MOTIFS: Record<string, string> = {
  refuse: 'Accès refusé pour cette session. Reconnectez-vous avec une adresse autorisée.',
  lien: 'Lien de connexion invalide ou expiré. Demandez un nouveau lien.',
  indisponible: 'Connexion indisponible : configuration du serveur incomplète.',
};

/** Page publique : aucune donnée du tableau de bord n'y est lue. */
export default async function Connexion({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { motif } = await searchParams;
  const texte = typeof motif === 'string' ? MOTIFS[motif] : undefined;
  return (
    <>
      <header className="entete">
        <Marque />
      </header>
      <main id="contenu">
        <h1>Connexion</h1>
        <p className="sous-titre">Accès réservé aux personnes autorisées. Aucun mot de passe : un lien et un code sont envoyés par email.</p>
        {texte ? (
          <div className="alerte" role="status">
            <p>{texte}</p>
          </div>
        ) : null}
        <FormulairesConnexion />
      </main>
    </>
  );
}
