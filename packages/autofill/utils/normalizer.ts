import type { NormalizerSpec } from "../types/dictionary";

export type Normalizer = { normalize: (str: string) => string; sanitize: (str: string) => string; sanitizeWithSpaces: (str: string) => string };

const CODE_POINT = /^U\+([0-9A-F]{4}|[1-9A-F][0-9A-F]{4}|10[0-9A-F]{4})$/;
const SCRIPT_NAME = /^[A-Za-z]+(?:_[A-Za-z]+)*$/;

const parseCodePoint = (notation: string): number | undefined => {
  const match = CODE_POINT.exec(notation);
  return match ? parseInt(match[1], 16) : undefined;
};

export const parseCodePointRange = (range: string): [number, number] | undefined => {
  const ends = range.split("..").map(parseCodePoint);
  const [start, end] = ends;
  return ends.length === 2 && start !== undefined && end !== undefined && start <= end ? [start, end] : undefined;
};

export const isScriptName = (name: string): boolean => SCRIPT_NAME.test(name);

const codePointEscape = (codePoint: number) => `\\u{${codePoint.toString(16)}}`;

const rangesClass = (ranges: string[]): string =>
  ranges
    .map(parseCodePointRange)
    .filter((range) => range !== undefined)
    .map(([start, end]) => `${codePointEscape(start)}-${codePointEscape(end)}`)
    .join("");

const scriptsClass = (scripts: string[]): string =>
  scripts
    .filter(isScriptName)
    .map((name) => `\\p{Script=${name}}`)
    .join("");

const compile = (characterClass: string) => new RegExp(characterClass, "gu"); // nosemgrep: gitlab.eslint.detect-non-literal-regexp, javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp

export const createNormalizer = ({ fold, form, dropMarks, recompose, keep }: NormalizerSpec): Normalizer => {
  const folds = new Map(Object.entries(fold));
  const foldClass = [...folds.keys()]
    .flatMap((key) => key.codePointAt(0) ?? [])
    .map(codePointEscape)
    .join("");
  const foldPattern = compile(`[${foldClass}]`);
  const dropPattern = compile(`[${rangesClass(dropMarks)}]`);
  const keepClass = `${rangesClass(keep.ranges)}${scriptsClass(keep.scripts)}`;

  const pipeline = (alsoKept: string) => {
    const outsideKeep = compile(`[^${keepClass}${alsoKept}]`);
    return (str: string): string => {
      const unmarked = str
        .trim()
        .toLowerCase()
        .replace(foldPattern, (char) => folds.get(char) ?? char)
        .normalize(form)
        .toLowerCase()
        .replace(dropPattern, "");
      return (recompose ? unmarked.normalize(recompose) : unmarked).replace(outsideKeep, "");
    };
  };

  // Brackets stay: attributes in `property[key]` format would otherwise cause false positives.
  return { normalize: pipeline(""), sanitize: pipeline("\\[\\]"), sanitizeWithSpaces: pipeline("\\s\\[\\]") };
};
