/** Which shadow roots does a query have to go through?
 *
 * Detectors run many queries on the same page. The registry is a flat list. This file groups it
 * by the tree of each host, and keeps the result until the registry changes. To limit the cost of
 * a query, it leaves out roots with nothing relevant and caps their number. */

import { MAX_INDEXED_ROOTS } from "../../constants/heuristics";
import { inputCandidateSelector, kAnchorLinkSelector, kButtonSelector, kDomGroupSelector, kFieldLabelSelector, kFieldSelector, kHeadingSelector } from "../../constants/selectors";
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
  version: number;
  /** Host -> root */
  roots: Map<Element, ShadowRoot>;
  /** Document or shadow root -> hosts sitting directly in that tree */
  hosts: Map<Node, Element[]>;
};

/** Checked once. At worst, a query searches a root which lost its content */
const relevantRoots = new WeakSet<ShadowRoot>();

const hasRelevantContent = (root: ShadowRoot): boolean => {
  if (relevantRoots.has(root)) return true;
  if (root.querySelector(kRelevantSelector) === null) return false;
  relevantRoots.add(root);
  return true;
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

/** Detection reads the tree dozens of times in a row, while roots rarely change */
const createCachedIndex = (create: () => HostIndex) => {
  let index: HostIndex | null = null;
  return () => (index?.version === shadowRegistry.version ? index : (index = create()));
};

const getFieldIndex = createCachedIndex(() => createIndex({ full: false }));
const getFullIndex = createCachedIndex(() => createIndex({ full: true }));

/** Returns `null` when the native methods are enough. Looking for fields happens on most
 * page changes: search only the roots with fields, however many others exist.
 * Any other selector for fields also works, but searches all roots. */
export const getIndex = (selector: string): HostIndex | null => {
  if (shadowRegistry.roots.size === 0) return null;
  const index = selector === inputCandidateSelector ? getFieldIndex() : getFullIndex();
  return index.roots.size > 0 ? index : null;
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
