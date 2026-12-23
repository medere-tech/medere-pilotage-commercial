import localFont from 'next/font/local';

/** Polices de la maquette, servies par le site : aucun appel à un tiers (licences dans ce dossier). */
export const aileron = localFont({
  src: [
    { path: './aileron-400.woff2', weight: '400', style: 'normal' },
    { path: './aileron-600.woff2', weight: '600', style: 'normal' },
    { path: './aileron-700.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--police-texte',
  display: 'swap',
  fallback: ['Helvetica Neue', 'Arial', 'sans-serif'],
});

/** Réservée au passage mis en valeur du constat. */
export const dmSerif = localFont({
  src: './dm-serif-text-400-italique.woff2',
  weight: '400',
  style: 'italic',
  variable: '--police-accent',
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Times New Roman',
  fallback: ['Georgia', 'serif'],
});
