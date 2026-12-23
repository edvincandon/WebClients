export type NormalizationForm = "NFC" | "NFD" | "NFKC" | "NFKD";

export type NormalizerSpec = {
  fold: Record<string, string>;
  form: NormalizationForm;
  dropMarks: string[];
  recompose: NormalizationForm | null;
  keep: { ranges: string[]; scripts: string[] };
};

export type DictionaryGuard = { minLength: number; maxLength: number };
export type DictionaryRegex = { source: string; flags: string };
export type Dictionary = { version: 1; normalizer: NormalizerSpec; guard: DictionaryGuard; regexes: Record<string, DictionaryRegex> };
