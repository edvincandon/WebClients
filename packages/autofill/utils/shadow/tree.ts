/** The native DOM methods, extended to shadow roots.
 *
 * "Composed" as in `getRootNode({ composed: true })`: a shadow root is a child of its host.
 * The `flatTree*` helpers also go through slots, for what depends on where an element is
 * rendered. On pages without shadow roots, these are strictly equivalent to the native
 * methods. */

import { MAX_FLAT_TREE_TEXT_NODES } from "../../constants/heuristics";
import { composedParent, isShadowElement, isShadowRoot, shadowPiercingContains } from "../shadow-dom";
import type { ComposedQueryOptions, HostIndex } from "./host-index";
import { getHostSelector, getIndex, getIndexedHosts, hasShadowContent } from "./host-index";
import { getShadowRoot, isOwnHost } from "./hosts";

export { composedParent, shadowPiercingContains };

const NON_TEXT_TAGS = new Set(["style", "script", "template", "noscript", "svg"]);

/** eg: for `input` in `<input 1/><x-field>#root <input 2/></x-field><input 3/>`
 * - matches: 1, 3 as the native method stops at roots
 * - hosts: `x-field`, whose root is queried the same way
 * - result: 1, 2, 3 */
const queryIndexed = <T extends Element>(idx: HostIndex, scope: ParentNode, selector: string): T[] => {
  /** The scope may be a host itself: its root comes before its children */
  const root = idx.roots.get(scope as Element);
  const result = root ? queryIndexed<T>(idx, root, selector) : [];
  const matches = Array.from(scope.querySelectorAll<T>(selector));
  const hosts = getIndexedHosts(idx, scope);
  if (hosts.length === 0) return result.concat(matches);

  /** Query matches & hosts at once: the browser returns these in tree order. The selector
   * is often long, and matches nothing: leave it out in this case. */
  const matched = new Set<Element>(matches);
  const targets = new Set(hosts);
  const hostSelector = getHostSelector(hosts);

  scope.querySelectorAll<T>(matches.length > 0 ? `${selector},${hostSelector}` : hostSelector).forEach((el) => {
    /** An element can be both, eg: a cluster on a host. The host selector also
     * matches unrelated elements, which are in neither of these sets. */
    if (matched.has(el)) result.push(el);
    if (targets.has(el)) queryIndexed<T>(idx, idx.roots.get(el)!, selector).forEach((match) => result.push(match));
  });

  return result;
};

/** `querySelectorAll`, in tree order. A selector is matched within
 * each tree: `form input` will not match across a shadow root. */
export const composedQueryAll = <T extends Element = HTMLElement>(scope: ParentNode, selector: string, options?: ComposedQueryOptions): T[] => {
  const idx = getIndex(options);
  return idx ? queryIndexed<T>(idx, scope, selector) : Array.from(scope.querySelectorAll<T>(selector));
};

/** `querySelectorAll(..).length`. Order does not matter: add up the native counts of each tree,
 * instead of a list of every element of the page. */
export const composedCount = (scope: ParentNode, selector: string, options?: ComposedQueryOptions): number => {
  const idx = getIndex(options);
  const count = scope.querySelectorAll(selector).length;
  if (!idx) return count;

  const roots = [scope as Element, ...getIndexedHosts(idx, scope)].flatMap((host) => idx.roots.get(host) ?? []);
  return roots.reduce((total, root) => total + composedCount(root, selector, options), count);
};

/** First match in the roots under `scope`. Most lookups find nothing: only sort when several roots match */
const queryFirstIndexed = <T extends Element>(idx: HostIndex, scope: ParentNode, selector: string): T | null => {
  const queryTree = (tree?: ParentNode) => (tree ? (tree.querySelector<T>(selector) ?? queryFirstIndexed<T>(idx, tree, selector)) : null);
  const match = queryTree(idx.roots.get(scope as Element));
  if (match) return match;

  const matches = getIndexedHosts(idx, scope).flatMap((host) => queryTree(idx.roots.get(host)) ?? []);
  return matches.sort(compareTreeOrder)[0] ?? null;
};

/** `querySelector`, the tree of `scope` first: the result is not always the first in tree order */
export const composedQuery = <T extends Element = HTMLElement>(scope: ParentNode, selector: string, options?: ComposedQueryOptions): T | null => {
  const match = scope.querySelector<T>(selector);
  const idx = match ? null : getIndex(options);
  return idx ? queryFirstIndexed<T>(idx, scope, selector) : match;
};

/** `closest` */
export const composedClosest = <T extends Element = HTMLElement>(el: Element, selector: string): T | null => {
  const match = el.closest<T>(selector);
  if (match || !isShadowElement(el)) return match;
  return composedClosest<T>((el.getRootNode() as ShadowRoot).host, selector);
};

/** Parent in the flat tree: slotted elements are rendered where their slot is. Ignores the
 * slots of closed roots, falls back to the parent in the page. */
export const flatTreeParent = (el: Element): HTMLElement | null => el.assignedSlot ?? composedParent(el);

/** `innerText`, along with the content of shadow roots & slots, which it leaves out. A label can
 * have both: the `*` of a required field in the page, and its name in the root of a component. */
export const flatTreeText = (el: HTMLElement): string => {
  const text = el.innerText ?? "";
  /** Components often have a `style` next to their fields, whose `innerText` is the CSS */
  if (NON_TEXT_TAGS.has(el.localName) && isShadowElement(el)) return "";
  if (!hasShadowContent(el)) return text;

  const parts: string[] = [];
  let visited = 0;

  const visit = (node: Node) => {
    if (visited++ >= MAX_FLAT_TREE_TEXT_NODES) return;
    if (node.nodeType === Node.TEXT_NODE) return parts.push(node.nodeValue ?? "");
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const child = node as HTMLElement;
    if (NON_TEXT_TAGS.has(child.localName) || isOwnHost(child)) return;

    /** Left out by `innerText` as well */
    const { display, visibility } = getComputedStyle(child);
    if (display === "none" || visibility === "hidden") return;

    /** What is rendered: assigned nodes for a slot (its children are only a
     * fallback), the root for a host, children for everything else. */
    const root = getShadowRoot(child);
    const slotted = child.localName === "slot" ? (child as HTMLSlotElement).assignedNodes() : [];
    (slotted.length > 0 ? slotted : (root ?? child).childNodes).forEach(visit);
  };

  visit(el);
  /** Too large for a label or a button: keep the full `innerText`, not a truncated text */
  if (visited > MAX_FLAT_TREE_TEXT_NODES && text.trim().length > 0) return text;
  /** Text nodes hold the whitespace of the HTML source, which `innerText` collapses */
  return parts.join(" ").replace(/\s+/g, " ").trim();
};

/** Hosts of the shadow roots an element is in, closest first */
export const getAncestorHosts = (el: Element): Element[] => {
  const root = el.getRootNode();
  return isShadowRoot(root) ? [root.host, ...getAncestorHosts(root.host)] : [];
};

/** Tree order. `compareDocumentPosition` is meaningless between two trees:
 * compare their hosts in the first common tree instead. */
export const compareTreeOrder = (a: Element, b: Element): number => {
  /** Tree -> the element of that tree which is `b`, or leads to it */
  const others = new Map([b, ...getAncestorHosts(b)].map((host) => [host.getRootNode(), host]));
  const own = [a, ...getAncestorHosts(a)].find((host) => others.has(host.getRootNode()));
  const other = own && others.get(own.getRootNode());

  if (!own || !other) return 0; /** Detached */
  /** One hosts the other: hosts come first */
  if (own === other) return a === b ? 0 : own === a ? -1 : 1;
  return own.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
};
