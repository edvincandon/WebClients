import { getShadowRoot } from '@protontech/autofill/utils/shadow/hosts';

import type { MaybeNull } from '../../types/utils';

/** Resolves the focused element, traversing Shadow DOM boundaries. Closed
 * shadow roots can only be entered from a content-script. */
export const getActiveElement = (root: Document | ShadowRoot = document): MaybeNull<Element> => {
    const active = root.activeElement;
    const shadowRoot = active && getShadowRoot(active as HTMLElement);
    return (shadowRoot && getActiveElement(shadowRoot)) ?? active;
};

/** Every tree keeps track of its own active element: asking the one the target
 * lives in avoids having to go through its hosts, which may be closed. */
export const isActiveElement = (target?: HTMLElement): boolean => {
    if (!(target && document.hasFocus())) return false;
    return (target.getRootNode() as Document | ShadowRoot).activeElement === target;
};
