import { inputCandidateSelector, kAnchorLinkSelector, kButtonSelector, kDomGroupSelector, kFieldSelector, kHeadingSelector } from "../../constants/selectors";
import { isShadowElement, isShadowRoot, shadowPiercingContains } from "../shadow-dom";
import { getShadowRoot, isCustomTag, isHostTag } from "./hosts";
import { shadowRegistry } from "./registry";

/** The "composed" tree is the page as the user sees it: the content of a shadow root
 * is part of its host. These helpers are the counterparts of the native DOM methods,
 * and strictly equivalent to them on pages without shadow roots. */

/** What the detectors look for around fields */
const kContentSelector = `${kFieldSelector}, iframe, label, form, ${kButtonSelector}, ${kAnchorLinkSelector}, ${kHeadingSelector}, ${kDomGroupSelector}`;

/** Roots with fields come first: this only leaves out the likes of icons & links */
const MAX_INDEXED_ROOTS = 256;
/** Matching gets slower with each selector */
const MAX_HOST_SELECTORS = 16;
const MAX_TEXT_NODES = 200;
const TEXTLESS_TAGS = new Set(["style", "script", "template", "noscript"]);

type HostIndex = {
  version: number;
  /** Host -> root */
  roots: Map<Element, ShadowRoot>;
  /** Document or shadow root -> hosts sitting directly in that tree */
  hosts: Map<Node, Element[]>;
};

/** Checked once: at worst, a root which lost its content is gone through for nothing */
const contentRoots = new WeakSet<ShadowRoot>();

const hasContent = (root: ShadowRoot): boolean => {
  if (contentRoots.has(root)) return true;
  if (root.querySelector(kContentSelector) === null) return false;
  contentRoots.add(root);
  return true;
};

const createIndex = (options: { content: boolean }): HostIndex => {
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

  const hasRoom = () => roots.size < MAX_INDEXED_ROOTS;
  shadowRegistry.fieldRoots.forEach((root) => hasRoom() && add(root));
  if (options.content) shadowRegistry.roots.forEach((root) => hasRoom() && hasContent(root) && add(root));

  return { version: shadowRegistry.version, roots, hosts };
};

const createCachedIndex = (create: () => HostIndex) => {
  let index: HostIndex | null = null;
  return () => (index?.version === shadowRegistry.version ? index : (index = create()));
};

const getFieldIndex = createCachedIndex(() => createIndex({ content: false }));
const getContentIndex = createCachedIndex(() => createIndex({ content: true }));

/** Returns `null` when the native methods are enough. Looking for fields happens on most
 * page changes: only go through the roots which have some, no matter how many others. */
const getIndex = (selector: string): HostIndex | null => {
  if (shadowRegistry.roots.size === 0) return null;
  const index = selector === inputCandidateSelector ? getFieldIndex() : getContentIndex();
  return index.roots.size > 0 ? index : null;
};

const getHostsIn = ({ hosts }: HostIndex, scope: ParentNode) => (hosts.get(scope.getRootNode()) ?? []).filter((host) => host !== scope && scope.contains(host));

/** Selector matching the hosts, along with a few other elements at worst */
const getHostSelector = (hosts: Element[]): string => {
  const describe = (el: Element) => {
    const tag = CSS.escape(el.localName);
    if (isCustomTag(el.localName)) return tag;
    if (el.id) return `${tag}#${CSS.escape(el.id)}`;
    return el.classList.length > 0 ? `${tag}.${CSS.escape(el.classList[0])}` : tag;
  };

  const selectors = new Set(hosts.map(describe));
  return Array.from(selectors.size > MAX_HOST_SELECTORS ? new Set(hosts.map((el) => CSS.escape(el.localName))) : selectors).join(",");
};

const collect = <T extends Element>(idx: HostIndex, scope: ParentNode, selector: string): T[] => {
  const root = idx.roots.get(scope as Element);
  const own = root ? collect<T>(idx, root, selector) : [];
  const matches = Array.from(scope.querySelectorAll<T>(selector));
  const hosts = getHostsIn(idx, scope);
  if (hosts.length === 0) return own.concat(matches);

  /** Query matches & hosts at once: the browser returns these in page order */
  const matched = new Set<Element>(matches);
  const targets = new Set(hosts);
  const result = own;

  scope.querySelectorAll<T>(`${selector},${getHostSelector(hosts)}`).forEach((el) => {
    if (matched.has(el)) result.push(el);
    if (targets.has(el)) collect<T>(idx, idx.roots.get(el)!, selector).forEach((match) => result.push(match));
  });

  return result;
};

/** `querySelectorAll`, in page order. A selector is matched within
 * each tree: `form input` will not match across a shadow root. */
export const composedQueryAll = <T extends Element = HTMLElement>(scope: ParentNode, selector: string): T[] => {
  const idx = getIndex(selector);
  return idx ? collect<T>(idx, scope, selector) : Array.from(scope.querySelectorAll<T>(selector));
};

/** `querySelectorAll(..).length`, without building a list out of large native results */
export const composedCount = (scope: ParentNode, selector: string): number => {
  const idx = getIndex(selector);
  const native = !idx || (!idx.roots.has(scope as Element) && getHostsIn(idx, scope).length === 0);
  return native ? scope.querySelectorAll(selector).length : collect(idx, scope, selector).length;
};

/** `querySelector`, light DOM first */
export const composedQuery = <T extends Element = HTMLElement>(scope: ParentNode, selector: string): T | null =>
  scope.querySelector<T>(selector) ?? (getIndex(selector) ? (composedQueryAll<T>(scope, selector)[0] ?? null) : null);

/** `parentElement`: the parent of the top elements in a shadow root is its host */
export const composedParent = (el: Element): HTMLElement | null => {
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  return parent && isShadowRoot(parent) ? (parent.host as HTMLElement) : null;
};

/** Parent on screen: slotted elements are rendered where their slot is. Slots of
 * closed roots are not exposed, falls back to the parent in the page. */
export const renderedParent = (el: Element): HTMLElement | null => el.assignedSlot ?? composedParent(el);

export const composedContains = shadowPiercingContains;

/** `closest` */
export const composedClosest = <T extends Element = HTMLElement>(el: Element, selector: string): T | null => {
  const match = el.closest<T>(selector);
  if (match || !isShadowElement(el)) return match;
  return composedClosest<T>((el.getRootNode() as ShadowRoot).host, selector);
};

/** `innerText` leaves out the content of shadow roots & slots. Only look for these when
 * there is no text otherwise, or next to a slot: reddit.com adds the `*` of required
 * fields in the shadow root, while the actual label is slotted. */
export const composedText = (el: HTMLElement): string => {
  const text = el.innerText ?? "";
  if (shadowRegistry.roots.size === 0) return text;
  if (text.trim().length > 0 && el.querySelector("slot") === null) return text;

  const parts: string[] = [];
  let visited = 0;

  const visit = (node: Node) => {
    if (visited++ >= MAX_TEXT_NODES) return;
    if (node.nodeType === Node.TEXT_NODE) return parts.push(node.nodeValue ?? "");
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const child = node as HTMLElement;
    if (TEXTLESS_TAGS.has(child.localName) || getComputedStyle(child).display === "none") return;

    const root = isHostTag(child.localName) ? getShadowRoot(child) : null;
    const slotted = child.localName === "slot" ? (child as HTMLSlotElement).assignedNodes() : [];
    (slotted.length > 0 ? slotted : (root ?? child).childNodes).forEach(visit);
  };

  visit(el);
  /** Too large to be a label or a button: do not trade the full text for its beginning */
  if (visited > MAX_TEXT_NODES && text.trim().length > 0) return text;
  return parts.join(" ").replace(/\s+/g, " ").trim();
};

/** Hosts of the shadow roots an element is in, closest first */
export const getShadowHosts = (el: Element): Element[] => {
  const root = el.getRootNode();
  return isShadowRoot(root) ? [root.host, ...getShadowHosts(root.host)] : [];
};

/** Page order. `compareDocumentPosition` is meaningless between two trees:
 * compare the hosts sitting in the first tree they share instead. */
export const composedCompare = (a: Element, b: Element): number => {
  const others = new Map([b, ...getShadowHosts(b)].map((host) => [host.getRootNode(), host]));
  const own = [a, ...getShadowHosts(a)].find((host) => others.has(host.getRootNode()));
  const other = own && others.get(own.getRootNode());

  if (!own || !other) return 0;
  /** One hosts the other: hosts come first */
  if (own === other) return a === b ? 0 : own === a ? -1 : 1;
  return own.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
};
