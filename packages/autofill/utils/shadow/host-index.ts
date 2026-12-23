/** Which shadow roots does a query have to go through?
 *
 * Detectors run many queries on the same page. The registry is a flat list. This file groups it
 * by the tree of each host, and keeps the result until the registry changes. To limit the cost of
 * a query, it leaves out roots with nothing relevant and caps their number. */

import { MAX_INDEXED_ROOTS } from "../../constants/heuristics";
import { kAnchorLinkSelector, kButtonSelector, kDomGroupSelector, kFieldLabelSelector, kFieldSelector, kHeadingSelector } from "../../constants/selectors";
import { isShadowRoot } from "../shadow-dom";
import { isCustomElementName } from "./hosts";
import { shadowRegistry } from "./registry";

/** What the detectors look for around fields */
const kRelevantSelector = `${kFieldSelector}, iframe, label, ${kFieldLabelSelector}, form, ${kButtonSelector}, ${kAnchorLinkSelector}, ${kHeadingSelector}, ${kDomGroupSelector}`;

/** Ids & classes of built-in hosts. Each selector is tried on
 * every element: above this, tag names alone are faster. */
const MAX_HOST_SELECTORS = 6;

/** Snapshot of the registry for lookups. Built again when `version` changes */
export type HostIndex = {
  /** `version` of the registry it was built from */
  version: number;
  /** Host -> root */
  roots: Map<Element, ShadowRoot>;
  /** Document or shadow root -> hosts sitting directly in that tree */
  hosts: Map<Node, Element[]>;
};

/** Checked once. At worst, a query searches a root which lost its content */
const relevantRoots = new WeakSet<ShadowRoot>();
/** Root -> its version when nothing relevant was found: checked again only if it changed since. Pages
 * can have hundreds of roots with only an icon. Added elements count as a change, attributes do not. */
const irrelevantRoots = new WeakMap<ShadowRoot, number>();

const hasRelevantContent = (root: ShadowRoot): boolean => {
  if (relevantRoots.has(root)) return true;

  const version = shadowRegistry.getRootVersion(root);
  if (irrelevantRoots.get(root) === version) return false;

  const relevant = root.querySelector(kRelevantSelector) !== null;
  if (relevant) relevantRoots.add(root);
  else irrelevantRoots.set(root, version);
  return relevant;
};

const createIndex = (options: { full: boolean }): HostIndex => {
  const roots: HostIndex["roots"] = new Map();
  const hosts: HostIndex["hosts"] = new Map();

  /** Parent roots are needed to reach the nested ones, even if they hold nothing else */
  const add = (root: ShadowRoot) => {
    const { host } = root;
    if (roots.has(host)) return;

    const tree = host.getRootNode();
    roots.set(host, root);
    hosts.set(tree, (hosts.get(tree) ?? []).concat(host));
    if (isShadowRoot(tree)) add(tree);
  };

  const hasCapacity = () => roots.size < MAX_INDEXED_ROOTS;
  shadowRegistry.fieldRoots.forEach((root) => hasCapacity() && add(root));
  if (options.full) shadowRegistry.roots.forEach((root) => hasCapacity() && hasRelevantContent(root) && add(root));

  return { version: shadowRegistry.version, roots, hosts };
};

/** Detection reads the tree dozens of times in a row, while roots rarely change. Drops the
 * index on the first lookup without any root: its hosts would keep a removed page in memory. */
const createCachedIndex = <T extends { version: number }>(create: () => T) => {
  let index: T | null = null;

  return () => {
    if (shadowRegistry.roots.size === 0) return (index = null);
    return index?.version === shadowRegistry.version ? index : (index = create());
  };
};

const getFieldIndex = createCachedIndex(() => createIndex({ full: false }));
const getFullIndex = createCachedIndex(() => createIndex({ full: true }));

export type ComposedQueryOptions = {
  /** Only search the roots with fields, however many others exist. Faster, but
   * only valid for `inputCandidateSelector`: anything else could be missed. */
  fieldRootsOnly?: boolean;
};

/** Returns `null` when the native methods are enough */
export const getIndex = ({ fieldRootsOnly = false }: ComposedQueryOptions = {}): HostIndex | null => {
  const index = fieldRootsOnly ? getFieldIndex() : getFullIndex();
  return index && index.roots.size > 0 ? index : null;
};

/** Whether the root of an element has fields, or leads to a nested one which does */
export const isFieldHost = (el: Element): boolean => getFieldIndex()?.roots.has(el) ?? false;

/** Every known host, also the ones which hold nothing of interest for queries, eg: only text */
const getAllHosts = createCachedIndex(() => {
  const { version, roots } = shadowRegistry;
  const hosts = new Set(Array.from(roots, (root) => root.host));
  const tags = new Set(Array.from(hosts, (host) => CSS.escape(host.localName)));
  return { version, hosts, selector: ["slot", ...tags].join(",") };
});

/** Whether some of what is rendered in `el` comes from a shadow root or a slot */
export const hasShadowContent = (el: Element): boolean => {
  const index = getAllHosts();
  if (!index) return false;

  const { hosts, selector } = index;
  const isShadowContent = (child: Element) => hosts.has(child) || child.localName === "slot";
  return isShadowContent(el) || Array.from(el.querySelectorAll(selector)).some(isShadowContent);
};

/** Hosts to search from `scope`. Nested hosts are reached from their parent root */
export const getIndexedHosts = ({ hosts }: HostIndex, scope: ParentNode) => (hosts.get(scope.getRootNode()) ?? []).filter((host) => host !== scope && scope.contains(host));

/** Selector matching the hosts, along with a few other elements at worst. Ids & classes matter
 * for built-in hosts: with `div` alone, detection takes 14ms instead of 12ms on a page with 4,000 of them. */
export const getHostSelector = (hosts: Element[]): string => {
  const toTag = (el: Element) => CSS.escape(el.localName);
  const toSelector = (el: Element) => {
    const tag = toTag(el);
    if (el.id) return `${tag}#${CSS.escape(el.id)}`;
    return el.classList.length > 0 ? `${tag}.${CSS.escape(el.classList[0])}` : tag;
  };

  const custom = hosts.filter((el) => isCustomElementName(el.localName));
  const builtIn = hosts.filter((el) => !isCustomElementName(el.localName));
  const selectors = new Set(builtIn.map(toSelector));
  return Array.from(new Set([...custom.map(toTag), ...(selectors.size > MAX_HOST_SELECTORS ? builtIn.map(toTag) : selectors)])).join(",");
};
