import type { MaybeNull } from '../../types/utils';
import { findAssignedSlot } from './custom-elements';

/** Gets the parent of an element, traversing through Shadow DOM boundaries.
 * Checks: slotted parent → regular parent → shadow host */
export const getParent = (el: HTMLElement): MaybeNull<HTMLElement> => {
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    return ((el.getRootNode() as ShadowRoot).host as HTMLElement) ?? null;
};

/** `Element.closest`, traversing slots & Shadow DOM boundaries */
export const getClosest = (el: Element, selector: string): MaybeNull<HTMLElement> => {
    const match = el.closest<HTMLElement>(selector);
    if (match) return match;

    const next = findAssignedSlot(el as HTMLElement) ?? (el.getRootNode() as ShadowRoot).host;
    return next ? getClosest(next, selector) : null;
};

/** Gets the nth parent of an element */
export const getNthParent = (el: HTMLElement, n: number): HTMLElement => {
    if (n === 0) return el;
    const parent = getParent(el);
    return parent ? getNthParent(parent, n - 1) : el;
};
