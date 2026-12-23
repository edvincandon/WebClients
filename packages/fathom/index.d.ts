import { Features, Inferrer } from "@protontech/ml-inference";

export class Fnode {
  element: HTMLElement;
  hasNoteFor: (key: string) => boolean;
  hasType: (type: string) => boolean;
  noteFor: <T>(key: string) => T | undefined;
  setNoteFor: <T>(key: string, note: T) => void;
  scoreFor: (type: string) => number;
  scoresSoFarFor: (type: string) => Map<string, number>;
  element: Element;
  _ruleset: BoundRuleset;
}

export class DomLHS {}

export class Lhs {}

export class DomQueryLhs {}

export function domQuery(query: (doc: Document) => HTMLElement[]): DomQueryLhs;

export class OutwardRhs {
  through: (effect: (fnode: Fnode) => unknown) => OutwardRhs;
}

export class InwardRule {}

export class OutwardRule {}

export class Rule {}

export class Ruleset {
  against(doc: Document): BoundRuleset;
  rules(): Rule[];
  models: Map<string, Inferrer<Features, number>>;
  prepass(): void;
}

export class BoundRuleset {
  get(thing: HTMLElement): Fnode;
  get(thing: string): Fnode[];
  get(thing: Lhs): Fnode[];
}

export class Side {
  when: (predicate: (fnode: Fnode) => boolean) => Side;
  note: (set: (fnode: Fnode) => unknown) => Side;
}

export type RuleOptions = { name?: string };

export function dom(selector: string): DomLHS;
export function out(key: string): OutwardRhs;
export function rule<L extends Lhs>(lhs: L, rhs: string | Side | OutwardRhs, options: RuleOptions): OutwardRule | InwardRule;
export function ruleset(rules: Rule[], models: Map<string, Inferrer<Features, number>>, prepass: () => void): Ruleset;
export function type(key: string): Side;
export function score(scoreOrCallback: number | ((fnode: Fnode) => number)): Side;

class NiceSet<T> extends Set<T> {
  pop(): T;
  extend(otherSet: Set<T>): NiceSet<T>;
  minus(otherSet: Set<T>): NiceSet<T>;
  toString(): string;
}

export const utils: {
  toDomElement: (el: Fnode | HTMLElement) => HTMLElement;
  windowForElement: (el: HTMLElement) => Window;
  ancestors: (el: HTMLElement) => Generator<HTMLElement>;
  linearScale: (value: number, min: number, max: number) => number;
  map: <T, K>(fn: (arg: T) => K, iterable: Iterable<T>) => Generator<K>;
  NiceSet: typeof NiceSet<T>;
};

export const clusters: {
  clusters: {
    (nodes: HTMLElement[], splittingDistance: number, compare: (a: HTMLElement, b: HTMLElement) => number): HTMLElement[][];
    (nodes: Fnode[], splittingDistance: number, compare: (a: Fnode, b: Fnode) => number): Fnode[][];
  };
};
