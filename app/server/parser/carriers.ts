/** Parcel carriers the app knows (parcels.ts); "other": a valid postal number from an unknown carrier. */
export const CARRIERS = [
  "laposte",
  "chronopost",
  "mondialrelay",
  "colisprive",
  "ups",
  "dhl",
  "dpd",
  "gls",
  "fedex",
  "usps",
  "other",
] as const;
export type Carrier = (typeof CARRIERS)[number];
