import { getActiveNormalizer } from "./dictionary";

export const normalizeString = (str: string) => getActiveNormalizer().normalize(str);
export const sanitizeString = (str: string) => getActiveNormalizer().sanitize(str);
export const sanitizeStringWithSpaces = (str: string) => getActiveNormalizer().sanitizeWithSpaces(str);
