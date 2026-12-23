import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import { aileron, dmSerif } from './_polices';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pilotage commercial, Médéré',
  // Outil privé : aucune indexation (lot 7 ; X-Robots-Tag est aussi posé par next.config.ts).
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#f9f5f2' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className={`${aileron.variable} ${dmSerif.variable}`}>
      <body>
        <a className="evitement" href="#contenu">
          Aller au contenu
        </a>
        {children}
      </body>
    </html>
  );
}
