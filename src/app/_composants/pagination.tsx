import { formaterNombre } from '@/lib/format/affichage';
import { nbPages, numerosDePage, TAILLE_PAGE } from '@/lib/kpi/pagination';

import { Icone } from './icones';

type Props = { nom: string; unite: string; page: number; total: number; adresse: (page: number) => string };

/** « Précédent », numéros, « Suivant ». Chaque page a son adresse : retour arrière et partage marchent, sans JavaScript. */
export function Pagination({ nom, unite, page, total, adresse }: Props) {
  const pages = nbPages(total);
  if (pages <= 1) return null;
  const voisin = (n: number, sens: 'gauche' | 'droite') => {
    const texte = sens === 'gauche' ? 'Précédent' : 'Suivant';
    const contenu = (
      <>
        {sens === 'gauche' && <Icone nom="gauche" taille={16} />}
        {texte}
        {sens === 'droite' && <Icone nom="droite" taille={16} />}
      </>
    );
    return n < 1 || n > pages ? (
      <span className="page-voisine" aria-hidden="true">
        {contenu}
      </span>
    ) : (
      <a className="page-voisine" href={adresse(n)} rel={sens === 'gauche' ? 'prev' : 'next'}>
        {contenu}
      </a>
    );
  };
  return (
    <nav className="pagination" aria-label={`Pages : ${nom}`}>
      <p>
        {unite} {formaterNombre((page - 1) * TAILLE_PAGE + 1)} à {formaterNombre(Math.min(page * TAILLE_PAGE, total))} sur {formaterNombre(total)}
      </p>
      <div>
        {voisin(page - 1, 'gauche')}
        <ol>
          {numerosDePage(page, pages).map((n, i) => (
            <li key={n ?? `saut-${i}`}>
              {n === null ? (
                <span aria-hidden="true">…</span>
              ) : (
                <a href={adresse(n)} aria-current={n === page ? 'page' : undefined}>
                  <span className="lecture">Page </span>
                  {formaterNombre(n)}
                </a>
              )}
            </li>
          ))}
        </ol>
        {voisin(page + 1, 'droite')}
      </div>
    </nav>
  );
}
