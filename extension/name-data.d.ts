// Types of the generated name-data.js. scripts/prepare-name-data.py writes the data, not this file.

/** One name: its spelling, its reading in katakana, and its reading in lowercase romaji. */
export type NameTuple = [spelling: string, kana: string, romaji: string];

export interface NameData {
  family: NameTuple[];
  male: NameTuple[];
  female: NameTuple[];
  neutral: NameTuple[];
}

export declare const NAME_DATA: NameData;
