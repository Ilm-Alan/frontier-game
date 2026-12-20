/** What a new captain already knows, by discovery scope: their home yard's rooms, and the yard and Faraday from space. */
export const STARTING_DISCOVERIES: Readonly<Record<string, readonly string[]>> = {
  "ZONE:ELLIS_YARD": ["YARD_WORKSHOP", "YARD_BERTH"],
  "SYSTEM:SOL": ["ELLIS_YARD", "FARADAY"],
};
