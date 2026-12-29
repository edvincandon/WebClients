/** Which elements can have a shadow root, and how to read it.
 *
 * Browsers only allow roots on custom elements & a few built-in ones: checking the tag
 * name first avoids asking all the others. Closed roots are read through extension
 * APIs, which pages can neither see nor block.
 *
 * An element can also get its root after we checked it, and nothing tells us when. This is
 * common for custom elements, whose HTML is often in the page before the script which
 * defines them: `watcher.ts` watches these. */

type ShadowRootAccessor = (el: HTMLElement) => ShadowRoot | null;
type ElementWithRootAccess = HTMLElement & { openOrClosedShadowRoot: ShadowRoot | null };
type ExtensionDOM = { dom?: { openOrClosedShadowRoot?: ShadowRootAccessor } };

/** Built-in elements allowed to host a shadow root, most common first
 * https://dom.spec.whatwg.org/#dom-element-attachshadow */
const BUILT_IN_HOSTS = ["div", "span", "p", "section", "article", "aside", "main", "nav", "header", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "body"];
const BUILT_IN_HOST_NAMES = new Set(BUILT_IN_HOSTS);

/** CSS cannot match on a hyphen in the tag name: exclude the most common tags
 * natively, `isCustomElementName` sorts out the few others. KEEP SORTED BY FREQUENCY:
 * the browser tries them in order, sorting them alphabetically is 3x slower. */
// prettier-ignore
const COMMON_TAGS = [
  "div", "span", "a", "li", "p", "td", "tr", "path", "g", "ul", "button", "img", "input", "label", "option", "svg", "script", "link", "meta",
  "style", "section", "h1", "h2", "h3", "h4", "h5", "h6", "i", "b", "strong", "em", "small", "br", "hr", "form", "select", "textarea",
  "table", "tbody", "thead", "tfoot", "th", "col", "colgroup", "caption",
  "ol", "dl", "dt", "dd", "code", "use", "circle", "rect", "defs", "iframe", "html", "head", "title",
];

/** Used by the first scan, which is synchronous. Leaves out all the built-in hosts,
 * eg: `body` & `header`: on Chrome, the first read of a closed root takes 4ms. */
export const kCustomElementSelector = `:not(${Array.from(new Set([...COMMON_TAGS, ...BUILT_IN_HOSTS])).join(",")})`;
export const kHostCandidateSelector = `${BUILT_IN_HOSTS.join(",")},${kCustomElementSelector}`;

/** Tag name predicates, for `Element.localName`. They run on every scanned element:
 * read the tag name once, and avoid `instanceof`. Both are slow in a content-script.
 * Not always a string: `form.localName` is the input in `<form><input name="localName" /></form>` */
export const isCustomElementName = (tag: unknown): tag is string => typeof tag === "string" && tag.includes("-");
export const isValidShadowHostName = (tag: unknown) => isCustomElementName(tag) || BUILT_IN_HOST_NAMES.has(tag as string);

/** Hosts of our own UI. Do not rely on their tag names: a page can use the same
 * ones to hide a root from us, eg: with an overlay over our dropdown. */
const ownHosts = new WeakSet<Element>();
export const addOwnHost = (el: Element) => ownHosts.add(el);
export const isOwnHost = (el: Element) => ownHosts.has(el);

/** Reads closed roots through the extension APIs. The page cannot tell.
 * - Firefox and Safari 26 expose a property on elements, in content-scripts only
 * - Chrome has `dom.openOrClosedShadowRoot`
 * - Older versions of Safari are limited to open roots */
const getOpenOrClosedShadowRoot: ShadowRootAccessor = (() => {
  if (typeof Element !== "undefined" && "openOrClosedShadowRoot" in Element.prototype) {
    return (el) => (el as ElementWithRootAccess).openOrClosedShadowRoot;
  }

  const { chrome, browser } = globalThis as { chrome?: ExtensionDOM; browser?: ExtensionDOM };
  const dom = [chrome?.dom, browser?.dom].find((api) => api?.openOrClosedShadowRoot);
  if (!dom) return () => null;

  return (el) => {
    try {
      return dom.openOrClosedShadowRoot!(el);
    } catch {
      /** Throws on non-HTML elements, eg: `<font-face>` in an SVG */
      return null;
    }
  };
})();

/** `el.shadowRoot` is `null` for closed roots: only extension APIs can reach these. Still comes first, as
 * these APIs are 40x slower on Chrome. Only for elements whose tag name was checked: see `getShadowRoot`. */
export const readShadowRoot: ShadowRootAccessor = (el) => el.shadowRoot ?? getOpenOrClosedShadowRoot(el);

/** Open or closed. Safe on any element, and free for the ones which cannot have a root */
export const getShadowRoot: ShadowRootAccessor = (el) => (isValidShadowHostName(el.localName) ? readShadowRoot(el) : null);

/** `el.assignedSlot` is `null` in closed roots: look for the slot in the root of the parent.
 * Slow on Chrome, do not use it on every element of a page. */
export const getAssignedSlot = (el: Element): HTMLSlotElement | null => {
  if (el.assignedSlot) return el.assignedSlot;

  const parent = el.parentElement;
  const slots = parent ? (getShadowRoot(parent)?.querySelectorAll("slot") ?? []) : [];
  return Array.from(slots).find((slot) => slot.assignedElements().includes(el)) ?? null;
};
