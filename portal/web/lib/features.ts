// Everything we sell, in one list: the home page and the search-engine data both read it.
import list from "./features.json";

export type Feature = { icon: string; title: string; href: string; price: string; blurb: string; points: string[] };
export const FEATURES: Feature[] = list;
