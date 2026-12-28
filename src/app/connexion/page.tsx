import { Marque } from '@/app/_composants/menu';
import { MESSAGE_INDISPONIBLE, MESSAGE_LIEN_INVALIDE } from '@/lib/acces/connexion';

import { Connexion } from './formulaires';

export const dynamic = 'force-dynamic';

const MOTIFS: Record<string, string> = {
  // Session ouverte puis adresse retirée de la liste : la personne a déjà prouvé que l'adresse est la sienne.
  refuse: 'Accès refusé pour cette session. Reconnectez-vous avec une adresse autorisée.',
  lien: MESSAGE_LIEN_INVALIDE,
  indisponible: MESSAGE_INDISPONIBLE,
};

/** Page publique (maquette Connexion) : aucune donnée du tableau de bord n'y est lue. */
export default async function PageConnexion({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { motif } = await searchParams;
  return (
    <div className="page-connexion">
      <Marque />
      <main id="contenu" className="carte">
        <Connexion avis={typeof motif === 'string' ? (MOTIFS[motif] ?? null) : null} />
      </main>
      <p className="note">Accès réservé. Aucun mot de passe à retenir.</p>
    </div>
  );
}
