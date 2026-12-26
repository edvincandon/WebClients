/** Which elements can have a shadow root, and how to read it.
 *
 * Browsers only allow roots on custom elements & a few built-in ones: checking the tag
 * name first avoids asking all the others. Closed roots are read through extension
 * APIs, which pages can neither see nor block. */

import { composedParent } from "../shadow-dom";

type ShadowRootAccessor = (el: HTMLElement) => ShadowRoot | null;
type ExtensionDOM = { dom?: { openOrClosedShadowRoot?: ShadowRootAccessor } };

/** Built-in elements allowed to host a shadow root, most common first
 * https://dom.spec.whatwg.org/#dom-element-attachshadow */
const BUILT_IN_HOSTS = ["div", "span", "p", "section", "article", "aside", "main", "nav", "header", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "body"];
const BUILT_IN_HOST_NAMES = new Set(BUILT_IN_HOSTS);
const MOUNT_POINT_TAGS = new Set(["div", "section", "article", "aside", "main", "body"]);

/** CSS cannot match on a hyphen in the tag name: exclude the most common tags
 * natively, `isCustomElementName` sorts out the few others. KEEP SORTED BY FREQUENCY:
 * the browser tries them in order, sorting them alphabetically is 3x slower. */
// prettier-ignore
const COMMON_TAGS = [
  "div", "span", "a", "li", "p", "td", "tr", "path", "g", "ul", "button", "img", "input", "label", "option", "svg", "script", "link", "meta",
  "style", "section", "h1", "h2", "h3", "h4", "h5", "h6", "i", "b", "strong", "em", "small", "br", "hr", "form", "select", "textarea",
  "table", "tbody", "thead", "tfoot", "th", "col", "colgroup", "caption",
];

export const kCustomElementSelector = `:not(${COMMON_TAGS.join(",")})`;
export const kHostCandidateSelector = `${BUILT_IN_HOSTS.join(",")},${kCustomElementSelector}`;

/** Tag name predicates, for `Element.localName`. They run on every scanned element:
 * read the tag name once, and avoid `instanceof`. Both are slow in a content-script. */
export const isCustomElementName = (tag: string) => tag.includes("-");
/** Our UI uses closed roots. The extension sets this prefix when it registers its custom elements */
const isPassElementName = (tag: string) => tag.startsWith("protonpass-");
export const isValidShadowHostName = (tag: string) => (isCustomElementName(tag) ? !isPassElementName(tag) : BUILT_IN_HOST_NAMES.has(tag));

/** Where an application can mount later. Excludes the many empty `span`
 * and `p` elements of a page. Frameworks may leave a comment behind, `:empty` ignores these. */
export const isMountPoint = (el: Element) => MOUNT_POINT_TAGS.has(el.localName) && (!el.firstChild || (!el.firstElementChild && el.matches(":empty")));

/** Reads closed roots through the extension APIs. The page cannot tell.
 * - Firefox and Safari 26 expose a property on elements, in content-scripts only
 * - Chrome has `dom.openOrClosedShadowRoot`
 * - Older versions of Safari are limited to open roots */
const getOpenOrClosedShadowRoot: ShadowRootAccessor = (() => {
  if (typeof Element !== "undefined" && "openOrClosedShadowRoot" in Element.prototype) {
    return (el) => (el as HTMLElement & { openOrClosedShadowRoot: ShadowRoot | null }).openOrClosedShadowRoot;
  }

  const { chrome, browser } = globalThis as { chrome?: ExtensionDOM; browser?: ExtensionDOM };
  const dom = [chrome?.dom, browser?.dom].find((api) => api?.openOrClosedShadowRoot);
  if (!dom) return () => null;

  return (el) => {
    try {
      return dom.openOrClosedShadowRoot!(el);
    } catch {
      /** Throws on non-HTML elements, the likes of `<font-face>` in an SVG */
      return null;
    }
  };
})();

/** `el.shadowRoot` is `null` for closed roots: only extension APIs can reach these.
 * Still comes first, as these APIs are 40x slower on Chrome. */
export const getShadowRoot: ShadowRootAccessor = (el) => el.shadowRoot ?? getOpenOrClosedShadowRoot(el);

/** `el.assignedSlot` is `null` in closed roots: look for the slot in the root of the parent.
 * Slow on Chrome, do not use it on every element of a page. Does not use `isValidShadowHostName`: a page can use the prefix of our elements for its own. */
export const getAssignedSlot = (el: Element): HTMLSlotElement | null => {
  if (el.assignedSlot) return el.assignedSlot;

  const parent = el.parentElement;
  if (!parent || !(isCustomElementName(parent.localName) || BUILT_IN_HOST_NAMES.has(parent.localName))) return null;

  const slots = getShadowRoot(parent)?.querySelectorAll("slot") ?? [];
  return Array.from(slots).find((slot) => slot.assignedElements().includes(el)) ?? null;
};

/** Parent in the flat tree: slotted elements are rendered where their slot is. Ignores the
 * slots of closed roots, falls back to the parent in the page. */
export const flatTreeParent = (el: Element): HTMLElement | null => el.assignedSlot ?? composedParent(el);
