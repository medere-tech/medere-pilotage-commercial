/** Accord réel en nombre : « 1 appel passé », « 25 appels passés » (singulier jusqu'à 1, comme en français). */
export function accorder(n: number, singulier: string, pluriel: string): string {
  return `${n} ${n > 1 ? pluriel : singulier}`;
}
