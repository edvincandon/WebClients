type ShadowRootAccessor = (el: HTMLElement) => ShadowRoot | null;
type ExtensionDOM = { dom?: { openOrClosedShadowRoot?: ShadowRootAccessor } };

/** Plain elements allowed to host a shadow root, most common first
 * https://dom.spec.whatwg.org/#dom-element-attachshadow */
const PLAIN_HOSTS = ["div", "span", "p", "section", "article", "aside", "main", "nav", "header", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "body"];
const PLAIN_HOST_TAGS = new Set(PLAIN_HOSTS);

/** CSS cannot match on a hyphen in the tag name: exclude the most common tags
 * natively, `isCustomTag` sorts out the few others. KEEP SORTED BY FREQUENCY:
 * the browser tries them in order, sorting them alphabetically is 3x slower. */
const COMMON_TAGS =
  "div,span,a,li,p,td,tr,path,g,ul,button,img,input,label,option,svg,script,link,meta,style,section,h1,h2,h3,h4,h5,h6,i,b,strong,em,small,br,hr,form,select,textarea,table,tbody,thead,tfoot,th,col,colgroup,caption";

export const kCustomHostSelector = `:not(${COMMON_TAGS})`;
export const kHostSelector = `${PLAIN_HOSTS.join(",")},${kCustomHostSelector}`;

/** Tag name predicates, for `Element.localName`. They run on every scanned element:
 * read the tag name once, and avoid `instanceof`. Both are slow in a content-script. */
export const isCustomTag = (tag: string) => tag.includes("-");
const isOwnTag = (tag: string) => tag.startsWith("protonpass-"); /* our UI lives in closed roots */
export const isHostTag = (tag: string) => (isCustomTag(tag) ? !isOwnTag(tag) : PLAIN_HOST_TAGS.has(tag));

/** Where an application is likely to be mounted later on. Frameworks may
 * leave a comment behind, `:empty` ignores these but not white-spaces. */
export const isMountPoint = (el: Element) => !el.firstChild || (!el.firstElementChild && el.matches(":empty"));

/** Reads closed roots through the extension APIs. The page cannot tell.
 * - Firefox exposes a property on elements, in content-scripts only
 * - Chrome and Safari 26 have `dom.openOrClosedShadowRoot`
 * - Older versions of Safari are limited to open roots */
const closedShadowRoot: ShadowRootAccessor = (() => {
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

export const getOpenShadowRoot: ShadowRootAccessor = (el) => el.shadowRoot;

/** `shadowRoot` first: the closed root API is 40x slower on Chrome */
export const getShadowRoot: ShadowRootAccessor = (el) => el.shadowRoot ?? closedShadowRoot(el);
