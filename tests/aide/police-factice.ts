/** Remplace next/font/local dans les tests : seul le compilateur de Next sait charger une police. */
export default function policeFactice(options: { variable: string }) {
  return { variable: options.variable, className: '' };
}
