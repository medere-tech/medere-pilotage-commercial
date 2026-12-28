import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Lot 8 (C17 et C23 amendées, décision de Déthié du 18/12/2026) : « plus aucune année
 * écrite en dur dans le code ni dans le SQL ». Les clients de N-1 et la réinscription en N
 * se déduisent de la date du jour à Paris. Ce test parcourt le code (hors commentaires)
 * de tout ce qui lit, calcule ou affiche ces clients, ainsi que la migration du lot 8.
 *
 * Exclu à dessein : le module d'IDs (src/lib/airtable/ids.ts), qui recopie les NOMS des
 * champs Airtable tels qu'ils sont dans la source (« … en 2026 », « 2025 - … ») ; le code
 * les cite par leur clé, jamais par une année.
 */

const DOSSIERS = ['src/lib/collecte/airtable', 'src/lib/kpi', 'src/lib/alertes', 'src/app/kpi', 'src/app/commerciaux', 'src/app/_fiche', 'src/app/devis-clients'];
const MIGRATION = 'supabase/migrations/20261221120000_annee_glissante_conversion.sql';
const ANNEE = /\b20[2-3]\d\b/;

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiers(chemin);
    return /\.(ts|tsx)$/.test(nom) ? [chemin] : [];
  });
}

/** Retire les commentaires `/* … *\/` et `// …` (hors URL), en gardant les numéros de ligne. */
function codeTs(source: string): string[] {
  const sansBlocs = source.replace(/\/\*[\s\S]*?\*\//g, (bloc) => bloc.replace(/[^\n]/g, ' '));
  return sansBlocs.split('\n').map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1'));
}

function codeSql(source: string): string[] {
  return source.split('\n').map((l) => l.replace(/--.*$/, ''));
}

function anneesEnDur(chemin: string, lignes: string[]): string[] {
  return lignes.flatMap((l, i) => (ANNEE.test(l) ? [`${chemin}:${i + 1} : ${l.trim()}`] : []));
}

describe('lot 8 : aucune année écrite en dur (année glissante)', () => {
  it('code TypeScript des clients, de la collecte Airtable, des KPI et de leurs écrans', () => {
    const trouvees = DOSSIERS.flatMap(fichiers).flatMap((f) => anneesEnDur(f, codeTs(readFileSync(f, 'utf8'))));
    expect(trouvees).toEqual([]);
  });

  it('migration SQL du lot 8', () => {
    expect(anneesEnDur(MIGRATION, codeSql(readFileSync(MIGRATION, 'utf8')))).toEqual([]);
  });

  it('le test lui-même voit une année en dur (contrôle de l’instrument)', () => {
    expect(anneesEnDur('x.ts', codeTs("const a = 'Clients 2025';\n// 2025 en commentaire\n/* 2026 */ const b = 1;"))).toEqual(["x.ts:1 : const a = 'Clients 2025';"]);
    expect(anneesEnDur('x.sql', codeSql("select make_date(2025, 1, 1); -- 2026"))).toEqual(['x.sql:1 : select make_date(2025, 1, 1);']);
  });
});
