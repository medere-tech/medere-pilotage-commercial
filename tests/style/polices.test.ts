import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

/*
 * Police de la maquette : chaque caractère affiché doit s'y trouver, sinon le navigateur en prend une
 * autre pour ce caractère. La table « cmap » (format 4) est lue directement dans le fichier WOFF2.
 */
const TABLES = 'cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.split(' ');

function cmap(fichier: string): Set<number> {
  const b = readFileSync(fichier);
  expect(b.toString('latin1', 0, 4)).toBe('wOF2');
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (;;) {
      const o = b[p++]!;
      v = v * 128 + (o & 127);
      if (!(o & 128)) return v;
    }
  };
  let debut = 0;
  let place: [number, number] | null = null;
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const o = b[p++]!;
    const nom = (o & 63) === 63 ? b.toString('latin1', p, (p += 4)).trim() : TABLES[o & 63]!;
    const origine = base128();
    const transforme = nom === 'glyf' || nom === 'loca' ? o >> 6 === 0 : o >> 6 !== 0;
    const taille = transforme ? base128() : origine;
    if (nom === 'cmap') place = [debut, taille];
    debut += taille;
  }
  const t = brotliDecompressSync(b.subarray(p, p + b.readUInt32BE(20))).subarray(place![0], place![0] + place![1]);
  const codes = new Set<number>();
  for (let i = 0; i < t.readUInt16BE(2); i++) {
    const s = t.readUInt32BE(4 + i * 8 + 4);
    if (t.readUInt16BE(s) !== 4) continue;
    const n = t.readUInt16BE(s + 6) / 2;
    for (let k = 0; k < n; k++) {
      const fin = t.readUInt16BE(s + 14 + 2 * k);
      const deb = t.readUInt16BE(s + 16 + 2 * n + 2 * k);
      for (let c = deb; c <= fin && c < 0xffff; c++) codes.add(c);
    }
  }
  return codes;
}

/** Lettres et signes des écrans, dont l'espace insécable et le vrai signe moins. */
const AFFICHES = [...'0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZéèêëàâçîïôöùûüœÉÈÀÇŒ.,:?!%€+’«»()/ \u00a0\u2212'];

describe('polices', () => {
  it.each(['aileron-400', 'aileron-600', 'aileron-700', 'dm-serif-text-400-italique'])('%s : aucun caractère affiché ne manque', (nom) => {
    const codes = cmap(`src/app/_polices/${nom}.woff2`);
    expect(AFFICHES.filter((c) => !codes.has(c.codePointAt(0)!))).toEqual([]);
  });

  it('partout la même police : champs, boutons et dessins en héritent', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    expect(css).toMatch(/body \{[^}]*font-family: var\(--police-texte\)/);
    expect(css).toMatch(/button, input, select, textarea \{ font: inherit; \}/);
    expect([...css.matchAll(/font-family:([^;]+);/g)].map((m) => /--police-(?:texte|accent)/.test(m[1]!))).not.toContain(false);
  });
});
