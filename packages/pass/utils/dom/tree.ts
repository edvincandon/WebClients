import {
    composedParent,
    flatTreeParent,
    getAssignedSlot,
    isShadowElement,
    shadowRegistry,
} from '@protontech/autofill/utils/shadow';

import type { MaybeNull } from '../../types/utils';

/** Gets the parent of an element, traversing through Shadow DOM boundaries.
 * Checks: slotted parent → regular parent → shadow host */
export const getParent = flatTreeParent;

/** `Element.closest` in the flat tree: goes through slots first, then hosts. Closed roots included.
 * The order matters with nested dialogs: the closest one can be around the slot, in a component. */
export const getClosest = (el: Element, selector: string): MaybeNull<HTMLElement> => {
    if (shadowRegistry.roots.size === 0 && !isShadowElement(el)) return el.closest<HTMLElement>(selector);

    let current: MaybeNull<Element> = el;
    while (current && !current.matches(selector)) current = getAssignedSlot(current) ?? composedParent(current);
    return current as MaybeNull<HTMLElement>;
};

/** Gets the nth parent of an element */
export const getNthParent = (el: HTMLElement, n: number): HTMLElement => {
    if (n === 0) return el;
    const parent = getParent(el);
    return parent ? getNthParent(parent, n - 1) : el;
};
