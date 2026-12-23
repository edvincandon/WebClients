import bundledDictionary from "../dictionary/generated/dictionary.json";
import type { Dictionary, DictionaryGuard, DictionaryRegex } from "../types/dictionary";
import type { Result } from "../types/utils";
import type { Normalizer } from "./normalizer";
import { createNormalizer, isScriptName, parseCodePointRange } from "./normalizer";

type RegexName = keyof typeof bundledDictionary.regexes;
type CompiledDictionary = { normalizer: Normalizer; guard: Readonly<DictionaryGuard>; regexes: Record<string, RegExp> };

const MAX_SOURCE_LENGTH = 10_000;
const MAX_GUARD_LENGTH = 5_000;
const MAX_LIST_LENGTH = 1_000;
const MAX_FOLD_LENGTH = 18;
const FORMS = ["NFC", "NFD", "NFKC", "NFKD"];
const REGEX_NAMES: string[] = Object.keys(bundledDictionary.regexes);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isInteger = (value: unknown): value is number => Number.isInteger(value);
const unknownKeys = (value: Record<string, unknown>, known: string[]): string[] => Object.keys(value).filter((key) => !known.includes(key));
const copyRecord = (value: unknown): unknown => (isRecord(value) ? { ...value } : value);
const copyList = (value: unknown): unknown => (Array.isArray(value) ? [...(value as unknown[])] : value);
const codePointLength = (text: string): number => Array.from(text).length;

const snapshotKeep = (keep: unknown): unknown => {
  if (!isRecord(keep)) return keep;
  const { ranges, scripts, ...rest } = keep;
  return { ...rest, ranges: copyList(ranges), scripts: copyList(scripts) };
};

const snapshotNormalizer = (normalizer: unknown): unknown => {
  if (!isRecord(normalizer)) return normalizer;
  const { fold, dropMarks, keep, ...rest } = normalizer;
  return { ...rest, fold: copyRecord(fold), dropMarks: copyList(dropMarks), keep: snapshotKeep(keep) };
};

const snapshot = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  const { normalizer, guard, regexes, ...rest } = value;
  const regexesCopy = isRecord(regexes) ? Object.fromEntries(Object.entries(regexes).map(([name, regex]) => [name, copyRecord(regex)])) : regexes;
  return { ...rest, normalizer: snapshotNormalizer(normalizer), guard: copyRecord(guard), regexes: regexesCopy };
};

const compileRegex = ({ source, flags }: DictionaryRegex) => new RegExp(source, flags); // nosemgrep: gitlab.eslint.detect-non-literal-regexp, javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp

const isForm = (value: unknown): boolean => typeof value === "string" && FORMS.includes(value);
const isFold = (value: unknown): boolean =>
  isRecord(value) && Object.keys(value).length <= MAX_LIST_LENGTH && Object.entries(value).every(([key, target]) => codePointLength(key) === 1 && typeof target === "string" && codePointLength(target) <= MAX_FOLD_LENGTH);
const isStringList = (value: unknown, isItem: (item: string) => boolean): boolean => Array.isArray(value) && value.length <= MAX_LIST_LENGTH && value.every((item) => typeof item === "string" && isItem(item));
const isRangeList = (value: unknown): boolean => isStringList(value, (range) => parseCodePointRange(range) !== undefined);
const isScriptList = (value: unknown): boolean => isStringList(value, isScriptName);
const rangesProblem = (field: string) => `${field} must be at most ${MAX_LIST_LENGTH} ranges written as U+0300..U+036F with start <= end`;

const keepProblems = (keep: unknown): string[] => {
  if (!isRecord(keep)) return ["normalizer.keep must be an object"];
  const { ranges, scripts } = keep;
  return [
    ...unknownKeys(keep, ["ranges", "scripts"]).map((key) => `unknown field normalizer.keep.${key}`),
    ...(isRangeList(ranges) ? [] : [rangesProblem("normalizer.keep.ranges")]),
    ...(isScriptList(scripts) ? [] : [`normalizer.keep.scripts must be at most ${MAX_LIST_LENGTH} script names`]),
  ];
};

const normalizerProblems = (normalizer: unknown): string[] => {
  if (!isRecord(normalizer)) return ["normalizer must be an object"];
  const { fold, form, dropMarks, recompose, keep } = normalizer;
  return [
    ...unknownKeys(normalizer, ["fold", "form", "dropMarks", "recompose", "keep"]).map((key) => `unknown field normalizer.${key}`),
    ...(isFold(fold) ? [] : [`normalizer.fold must map at most ${MAX_LIST_LENGTH} single code points to strings of at most ${MAX_FOLD_LENGTH} code points`]),
    ...(isForm(form) ? [] : ["normalizer.form must be NFC, NFD, NFKC or NFKD"]),
    ...(isRangeList(dropMarks) ? [] : [rangesProblem("normalizer.dropMarks")]),
    ...(recompose === null || isForm(recompose) ? [] : ["normalizer.recompose must be null, NFC, NFD, NFKC or NFKD"]),
    ...keepProblems(keep),
  ];
};

const guardProblems = (guard: unknown): string[] => {
  if (!isRecord(guard)) return ["guard must be an object"];
  const { minLength, maxLength } = guard;
  const inRange = isInteger(minLength) && isInteger(maxLength) && minLength >= 1 && minLength <= maxLength && maxLength <= MAX_GUARD_LENGTH;
  return [...unknownKeys(guard, ["minLength", "maxLength"]).map((key) => `unknown field guard.${key}`), ...(inRange ? [] : [`guard needs integers with 1 <= minLength <= maxLength <= ${MAX_GUARD_LENGTH}`])];
};

const regexProblems = (name: string, regex: unknown): string[] => {
  if (!isRecord(regex)) return [`${name} must be an object`];
  const { source, flags } = regex;
  return [
    ...unknownKeys(regex, ["source", "flags"]).map((key) => `unknown field ${name}.${key}`),
    ...(typeof source === "string" && source.length > 0 && source.length <= MAX_SOURCE_LENGTH ? [] : [`${name}.source must be a string of 1 to ${MAX_SOURCE_LENGTH} characters`]),
    ...(typeof flags === "string" && /^[iu]*$/.test(flags) ? [] : [`${name}.flags may only contain i and u`]),
  ];
};

const regexesProblems = (regexes: unknown): string[] => {
  if (!isRecord(regexes)) return ["regexes must be an object"];
  const names = Object.keys(regexes);
  return [
    ...REGEX_NAMES.filter((name) => !names.includes(name)).map((name) => `missing regex ${name}`),
    ...unknownKeys(regexes, REGEX_NAMES).map((name) => `unknown regex ${name}`),
    ...names.filter((name) => REGEX_NAMES.includes(name)).flatMap((name) => regexProblems(name, regexes[name])),
  ];
};

const compileProblem = (name: string, compile: () => unknown): string[] => {
  try {
    compile();
    return [];
  } catch (error) {
    return [`${name} does not compile: ${error instanceof Error ? error.message : "unknown error"}`];
  }
};

const compileProblems = ({ normalizer, regexes }: Dictionary): string[] => [
  ...compileProblem("normalizer", () => createNormalizer(normalizer)),
  ...Object.entries(regexes).flatMap(([name, regex]) => compileProblem(name, () => compileRegex(regex))),
];

export const validateDictionary = (input: unknown): Result<Dictionary, string[]> => {
  const value = snapshot(input);
  if (!isRecord(value)) return { ok: false, error: ["dictionary must be an object"] };
  const problems = [
    ...unknownKeys(value, ["version", "normalizer", "guard", "regexes"]).map((key) => `unknown field ${key}`),
    ...(value.version === 1 ? [] : ["version must be 1"]),
    ...normalizerProblems(value.normalizer),
    ...guardProblems(value.guard),
    ...regexesProblems(value.regexes),
  ];
  if (problems.length > 0) return { ok: false, error: problems };
  const dictionary = value as Dictionary;
  const compileErrors = compileProblems(dictionary);
  return compileErrors.length > 0 ? { ok: false, error: compileErrors } : { ok: true, value: dictionary };
};

const compileDictionary = ({ normalizer, guard, regexes }: Dictionary): CompiledDictionary => ({
  normalizer: createNormalizer(normalizer),
  guard: Object.freeze({ minLength: guard.minLength, maxLength: guard.maxLength }),
  regexes: Object.fromEntries(Object.entries(regexes).map(([name, regex]) => [name, compileRegex(regex)])),
});

const bundled = compileDictionary(bundledDictionary as Dictionary);
let active = bundled;

export const loadDictionary = (value: unknown): Result<void, string[]> => {
  const result = validateDictionary(value);
  if (!result.ok) return result;
  active = compileDictionary(result.value);
  return { ok: true, value: undefined };
};

export const resetDictionary = () => {
  active = bundled;
};

export const getActiveNormalizer = (): Normalizer => active.normalizer;

export const getActiveGuard = (): Readonly<DictionaryGuard> => active.guard;

export const activeRegexes = Object.fromEntries(REGEX_NAMES.map((name) => [name, { test: (str: string) => active.regexes[name].test(str) }])) as Record<RegexName, Pick<RegExp, "test">>;
