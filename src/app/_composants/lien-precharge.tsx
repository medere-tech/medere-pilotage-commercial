'use client';

import Link from 'next/link';
import { useEffect, useState, type ComponentProps } from 'react';

import { suivrePreparation } from './preparation';

const pageRemplie = () => document.readyState === 'complete' && document.querySelector('.squelette') === null;

/**
 * Lien du menu dont la vue entière se prépare d'avance (lot 9.7b), à son tour (`rang`), une fois la page
 * affichée remplie : elle passe toujours en premier. `rang` null : seul le squelette de la vue est préparé.
 */
export function LienPrecharge({ rang, ...lien }: ComponentProps<typeof Link> & { rang: number | null }) {
  const [enPreparation, setEnPreparation] = useState(false);
  useEffect(() => (rang === null ? undefined : suivrePreparation(rang, pageRemplie, setEnPreparation)), [rang]);
  return <Link {...lien} prefetch={enPreparation ? true : null} />;
}
