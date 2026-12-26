import {
    isHidden,
    isIgnored,
    isProcessed,
    selectFormCandidates,
    selectInputCandidates,
    shadowPiercingContains,
    shadowRegistry,
    shallowShadowQuerySelector,
} from '@protontech/autofill';
import { isValidShadowHostName } from '@protontech/autofill/utils/shadow/hosts';

import type { MaybeNull } from '@proton/pass/types/utils';
import { isFormElement, isHTMLElement, isInputElement, isValidInputElement } from '@proton/pass/utils/dom/predicates';
import { and, not, or } from '@proton/pass/utils/fp/predicates';

/** Elements excluded from form/field container checks.
 * Use with `childElementCount` to also skip leaf nodes. */
export const IGNORED_TAGS = new Set([
    'PICTURE',
    'VIDEO',
    'AUDIO',
    'BUTTON',
    'A',
    'SCRIPT',
    'NOSCRIPT',
    'LINK',
    'OBJECT',
    'IFRAME',
    /** svg `tagNames` are always lowercased
     * on `Element.tagName` */
    'svg',
    'g',
]);

const IGNORED_ROLES = new Set(['button', 'link', 'menuitem', 'checkbox', 'radio', 'switch']);

const isUnprocessed = not(or(isProcessed, isIgnored));
const isUnprocessedInput = and(isValidInputElement, isUnprocessed);
export const isProcessableInput = or(isUnprocessedInput, isHidden);

const hasProcessableForms = (target?: Document | HTMLElement) =>
    selectFormCandidates(target).some(or(isUnprocessed, isHidden));

export const hasProcessableFields = (target?: Document | HTMLElement) =>
    selectInputCandidates(target).some(isProcessableInput);

export const hasProcessableNodes = or(hasProcessableForms, hasProcessableFields);

/** Filters potential form/field containers by:
 * - Valid HTMLElement with children, or a host with fields in its shadow root
 * - Non-blacklisted ARIA roles
 * - Non-blacklisted HTML tags
 * Used to optimize mutation/transition checks */
export const isParentOfInterest = (node: Node | EventTarget): node is HTMLElement => {
    if (!isHTMLElement(node)) return false;
    if (node.childElementCount === 0 && !(isValidShadowHostName(node.localName) && containsFieldRoot(node)))
        return false;
    if (node.role && IGNORED_ROLES.has(node.role)) return false;
    return !IGNORED_TAGS.has(node.tagName);
};

const isNodeOfInterestFactory =
    (subtreeCheck: (el: HTMLElement) => boolean) =>
    (node: Node | EventTarget): node is HTMLElement =>
        isInputElement(node) || isFormElement(node) || (isHTMLElement(node) && subtreeCheck(node));

export const isNodeOfInterest = isNodeOfInterestFactory(isParentOfInterest);
export const isAddedNodeOfInterest = isNodeOfInterestFactory(hasProcessableFields);

/** The registry prunes removed roots later: their hosts can still match here. An element and its
 * content are all connected or all detached. This check is cheap and comes first, as pages can
 * remove thousands of nodes at once. */
const containsFieldRoot = (el: HTMLElement) => {
    const { isConnected } = el; /** `true` if moved rather than removed */
    return Array.from(shadowRegistry.fieldRoots).some(
        ({ host }) => host.isConnected === isConnected && shadowPiercingContains(el, host as HTMLElement)
    );
};

export const isRemovedNodeOfInterest = isNodeOfInterestFactory(
    (el) => el.querySelector('form, input') !== null || containsFieldRoot(el)
);

export const selectNodeFromPath = (root: HTMLElement | Document, [head, ...tail]: string[]): MaybeNull<HTMLElement> => {
    const start = shallowShadowQuerySelector(root, head);
    if (!start) return null;

    return tail.reduce<MaybeNull<HTMLElement>>((parent, next) => {
        if (parent === null) return null;
        return shallowShadowQuerySelector(parent, next);
    }, start);
};
