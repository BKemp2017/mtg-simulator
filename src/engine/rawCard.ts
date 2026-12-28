// Card data as it arrives from Scryfall, before the engine reads it.

/** The subset of a Scryfall card object the app uses. */
export interface RawFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  colors?: string[];
}
export interface RawCard extends RawFace {
  id: string;
  oracle_id?: string;
  layout?: string;
  cmc?: number;
  color_identity?: string[];
  keywords?: string[];
  legalities?: Record<string, string>;
  card_faces?: RawFace[];
  set?: string;
  collector_number?: string;
  artist?: string;
  game_changer?: boolean;
  scryfall_uri?: string;
  hasBackImage?: boolean;
  token?: boolean;
  /** Set on a token that copies another card, with whatever is different about it. */
  copyOf?: { id: string; changes: CopyChanges };
}

/** "Except it isn't legendary, it has haste, and it's an Illusion in addition to its other types." */
export interface CopyChanges {
  notLegendary?: boolean;
  keywords?: string[];
  subtypes?: string[];
  /** "Except his name is…" */
  name?: string;
}
