/** The native DOM methods, extended to shadow roots.
 *
 * "Composed" as in `getRootNode({ composed: true })`: a shadow root is a child of its host.
 * The `flatTree*` helpers also go through slots, for what depends on where an element is
 * rendered. On pages without shadow roots, these are strictly equivalent to the native
 * methods. */

import { MAX_FLAT_TREE_TEXT_NODES } from "../../constants/heuristics";
import { composedParent, isShadowElement, isShadowRoot, shadowPiercingContains } from "../shadow-dom";
import type { HostIndex } from "./host-index";
import { getHostSelector, getIndex, getIndexedHosts } from "./host-index";
import { flatTreeParent, getShadowRoot, isValidShadowHostName } from "./hosts";
import { shadowRegistry } from "./registry";

export { composedParent, flatTreeParent, shadowPiercingContains };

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

  /** Query matches & hosts at once: the browser returns these in tree order */
  const matched = new Set<Element>(matches);
  const targets = new Set(hosts);

  scope.querySelectorAll<T>(`${selector},${getHostSelector(hosts)}`).forEach((el) => {
    /** An element can be both, eg: a cluster on a host. The host selector also
     * matches unrelated elements, which are in neither of these sets. */
    if (matched.has(el)) result.push(el);
    if (targets.has(el)) queryIndexed<T>(idx, idx.roots.get(el)!, selector).forEach((match) => result.push(match));
  });

  return result;
};

/** `querySelectorAll`, in tree order. A selector is matched within
 * each tree: `form input` will not match across a shadow root. */
export const composedQueryAll = <T extends Element = HTMLElement>(scope: ParentNode, selector: string): T[] => {
  const idx = getIndex(selector);
  return idx ? queryIndexed<T>(idx, scope, selector) : Array.from(scope.querySelectorAll<T>(selector));
};

/** `querySelectorAll(..).length`, without building a list out of large native results */
export const composedCount = (scope: ParentNode, selector: string): number => {
  const idx = getIndex(selector);
  const native = !idx || (!idx.roots.has(scope as Element) && getIndexedHosts(idx, scope).length === 0);
  return native ? scope.querySelectorAll(selector).length : queryIndexed(idx, scope, selector).length;
};

/** `querySelector`, the tree of `scope` first */
export const composedQuery = <T extends Element = HTMLElement>(scope: ParentNode, selector: string): T | null =>
  scope.querySelector<T>(selector) ?? (getIndex(selector) ? (composedQueryAll<T>(scope, selector)[0] ?? null) : null);

/** `closest` */
export const composedClosest = <T extends Element = HTMLElement>(el: Element, selector: string): T | null => {
  const match = el.closest<T>(selector);
  if (match || !isShadowElement(el)) return match;
  return composedClosest<T>((el.getRootNode() as ShadowRoot).host, selector);
};

/** `innerText` leaves out the content of shadow roots & slots. Read these only when
 * `innerText` is empty, or the element contains a slot: a component may add the `*` of required
 * fields in its shadow root, while the actual label is slotted. */
export const flatTreeText = (el: HTMLElement): string => {
  const text = el.innerText ?? "";
  if (shadowRegistry.roots.size === 0) return text;
  if (NON_TEXT_TAGS.has(el.localName)) return "";
  if (text.trim().length > 0 && el.querySelector("slot") === null) return text;

  const parts: string[] = [];
  let visited = 0;

  const visit = (node: Node) => {
    if (visited++ >= MAX_FLAT_TREE_TEXT_NODES) return;
    if (node.nodeType === Node.TEXT_NODE) return parts.push(node.nodeValue ?? "");
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const child = node as HTMLElement;
    if (NON_TEXT_TAGS.has(child.localName)) return;

    /** Left out by `innerText` as well */
    const { display, visibility } = getComputedStyle(child);
    if (display === "none" || visibility === "hidden") return;

    /** What is rendered: assigned nodes for a slot (its children are only a
     * fallback), the root for a host, children for everything else. */
    const root = isValidShadowHostName(child.localName) ? getShadowRoot(child) : null;
    const slotted = child.localName === "slot" ? (child as HTMLSlotElement).assignedNodes() : [];
    (slotted.length > 0 ? slotted : (root ?? child).childNodes).forEach(visit);
  };

  visit(el);
  /** Too large for a label or a button: keep the full `innerText`, not a truncated text */
  if (visited > MAX_FLAT_TREE_TEXT_NODES && text.trim().length > 0) return text;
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
