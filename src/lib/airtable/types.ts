/** Forme du module de configuration des IDs Airtable (`ids.ts`). */
export type ConfigOption = { readonly id: string; readonly nom: string };

export type ConfigChamp = {
  readonly id: string;
  readonly nom: string;
  /** Type renvoyé par l'API de schéma Airtable (`currency`, `formula`, `singleSelect`…). */
  readonly type: string;
  /** Pour un select : toutes ses options. Une option nouvelle est signalée par `ids:verify`. */
  readonly options?: Readonly<Record<string, ConfigOption>>;
};

export type ConfigTable = {
  readonly id: string;
  readonly nom: string;
  readonly champs: Readonly<Record<string, ConfigChamp>>;
};

export type ConfigAirtable = {
  readonly base: { readonly id: string; readonly nom: string };
  readonly tables: Readonly<Record<string, ConfigTable>>;
};
