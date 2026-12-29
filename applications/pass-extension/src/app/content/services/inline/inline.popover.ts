import type { CustomElementRef } from '@proton/pass/utils/dom/create-element';
import { POPOVER_SUPPORTED, TopLayerManager, hidePopover, showPopover } from '@proton/pass/utils/dom/popover';
import { repaint } from '@proton/pass/utils/dom/repaint';

import type { ProtonPassRoot } from './custom-elements/ProtonPassRoot';
import type { InlineRegistry } from './inline.registry';

export interface PopoverController {
    root: CustomElementRef<ProtonPassRoot>;
    open: () => void;
    close: () => void;
    /** Whether another of our iframes is over this one */
    isBehindSiblingApp: (iframe: HTMLIFrameElement) => boolean;
}

const SHADOW_OFFSET = 2;
const SHADOW_BLUR = 10;
export const IFRAME_SHADOW = `0 ${SHADOW_OFFSET}px ${SHADOW_BLUR}px rgb(0 0 0 / 0.3)`;
/** How far (px) Chrome paints it around the iframe: 1.5 times the blur radius */
const SHADOW_EXTENT = SHADOW_OFFSET + SHADOW_BLUR * 1.5;

/** The shadow counts: it is enough for the browser to report what is under it as covered */
const isOverlapping = (above: DOMRect, below: DOMRect): boolean =>
    above.left - SHADOW_EXTENT < below.right &&
    above.right + SHADOW_EXTENT > below.left &&
    above.top - SHADOW_EXTENT < below.bottom &&
    above.bottom + SHADOW_EXTENT > below.top;

export const createPopoverController = (registry: InlineRegistry): PopoverController => {
    /** Bind the controller to the current root element */
    const root = registry.root;

    return {
        root,
        open: () => {
            if (POPOVER_SUPPORTED) {
                root.customElement.setAttribute('popover', 'manual');
                const opened = !TopLayerManager.isGuarding(root.customElement);

                if (opened) {
                    /** The page may have opened it already: show it again to be on top */
                    hidePopover(root.customElement);
                    showPopover(root.customElement);
                }

                /** Safari won't paint the popover host's contents under page zoom.
                 * Force a reflow as a workaround: needs investigation/report. */
                if (BUILD_TARGET === 'safari') repaint(root.customElement);
                /** Shared by the dropdown and the toast. If one is already open, do not
                 * arm again: overlays seen in the meantime would be forgotten. */
                if (opened) TopLayerManager.arm(root.customElement);
            } else root.customElement.removeAttribute('popover');
        },
        close: () => {
            if (POPOVER_SUPPORTED) {
                const { dropdown, toast } = registry;
                /** Prevents closing the root popover when both dropdown and
                 * toasts are active. Since both apps share the same
                 * popover container, closing one should not affect the other */
                if (dropdown?.getState().visible || toast?.getState().visible) return;
                else {
                    hidePopover(root.customElement);
                    TopLayerManager.disarm();
                }
            }
        },
        /** The dropdown and the toast can overlap: the last one in the DOM is on top */
        isBehindSiblingApp: (iframe) => {
            const rect = iframe.getBoundingClientRect();
            return Array.from(root.shadowRoot.querySelectorAll('iframe.visible')).some(
                (el) =>
                    iframe.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
                    isOverlapping(el.getBoundingClientRect(), rect)
            );
        },
    };
};
