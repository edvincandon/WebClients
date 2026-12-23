/** Groups fields into forms, when some of them are in shadow roots.
 *
 * Fields are grouped by how close they are in the page. This goes wrong when a component,
 * eg: a search bar, sits next to a login form of the page. Self-contained forms of the page
 * come first, the rest is grouped as usual. Skipped if nothing to group is in a shadow root. */

import { inputCandidateSelector, kButtonSubmitSelector } from "../../constants/selectors";
import { isShadowElement, shadowPiercingContains } from "../shadow-dom";

type ClusterOptions = {
  /** Groups related elements */
  cluster: (els: HTMLElement[]) => HTMLElement[][];
  /** Element standing for the form of a cluster */
  getClusterAncestor: (cluster: HTMLElement[]) => HTMLElement;
  isTopFrameBody: (el: HTMLElement) => boolean;
};

export const isInDocumentTree = (el: HTMLElement) => !isShadowElement(el);

/** Two or more inputs, not only passwords, and a submit button. Less than this can be one part of a
 * form, eg: next to a component with the email in its shadow root. */
const isSelfContainedForm = (cluster: HTMLElement[]) => {
  const inputs = cluster.filter((el) => el.matches(inputCandidateSelector));
  return inputs.length > 1 && inputs.some((el) => el.getAttribute("type") !== "password") && cluster.some((el) => el.matches(kButtonSubmitSelector));
};

/** The other clusters must not contain a self-contained form, or be the whole page. If one does, split
 * it into document and shadow elements. Several shadow fields around a form are not split: this
 * would break logins with one root per field. */
export const resolveCrossTreeClusters = (candidates: HTMLElement[], { cluster, getClusterAncestor, isTopFrameBody }: ClusterOptions): HTMLElement[] => {
  const selfContained = cluster(candidates.filter(isInDocumentTree)).filter((els) => isSelfContainedForm(els) && !isTopFrameBody(getClusterAncestor(els)));
  const forms = selfContained.map(getClusterAncestor);
  const clustered = new Set(selfContained.flat());
  const isTooBroad = (ancestor: HTMLElement) => isTopFrameBody(ancestor) || forms.some((form) => shadowPiercingContains(ancestor, form));

  /** The host of the field. If a form is slotted in this host: the topmost parent of the field in the root. This is
   * the field itself when it has no parent in there: it is then left out, rather than merged with that form. */
  const getShadowFieldAncestor = (field: HTMLElement): HTMLElement => {
    const host = (field.getRootNode() as ShadowRoot).host as HTMLElement;
    if (!isTooBroad(host)) return host;
    let ancestor = field;
    while (ancestor.parentElement) ancestor = ancestor.parentElement;
    return ancestor;
  };

  const resolve = (els: HTMLElement[]): HTMLElement[] => {
    const ancestor = getClusterAncestor(els);
    if (!isTooBroad(ancestor)) return [ancestor];

    const inDocument = els.filter(isInDocumentTree);
    const inShadow = els.filter(isShadowElement);
    if (inDocument.length > 0 && inShadow.length > 0) return [...resolve(inDocument), ...resolve(inShadow)];

    /** For a single field, a closer element can stand for it. Several fields have no closer common ancestor */
    return [inShadow.length === 1 ? getShadowFieldAncestor(inShadow[0]) : ancestor];
  };

  return forms.concat(cluster(candidates.filter((el) => !clustered.has(el))).flatMap(resolve));
};
