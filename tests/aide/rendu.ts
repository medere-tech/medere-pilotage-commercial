import type { ReactElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';

/**
 * Rend une page entière, parties lentes comprises (Suspense) : le HTML que le navigateur a sous les
 * yeux une fois tout arrivé. `progressiveChunkSize` infini : chaque partie reste à sa place dans le HTML.
 */
export async function rendreComplet(element: ReactElement): Promise<string> {
  const flux = await renderToReadableStream(element, { progressiveChunkSize: Infinity });
  await flux.allReady;
  // Les repères de React (commentaires) ne sont ni affichés ni lus.
  return (await new Response(flux).text()).replace(/<!--.*?-->/gs, '');
}
