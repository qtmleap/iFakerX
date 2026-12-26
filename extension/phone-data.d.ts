// Types of the generated phone-data.js. scripts/prepare-phone-data.py writes the data, not this file.

/** `payload` is the JSON text of a `PhonePayload` (see src/types.ts), and `sha256` the lowercase hex digest of that text. */
export interface PhoneData {
  payload: string;
  sha256: string;
}

export declare const PHONE_DATA: PhoneData;
