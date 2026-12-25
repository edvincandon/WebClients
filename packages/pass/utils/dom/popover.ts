import { shadowRegistry } from '@protontech/autofill/utils/shadow';

import lastItem from '@proton/utils/lastItem';

import type { MaybeNull } from '../../types/utils';
import { eq } from '../fp/predicates';
import { safeCall } from '../fp/safe-call';
import { createListenerStore } from '../listener/factory';
import { isHTMLElement } from './predicates';
import { getClosest } from './tree';

export const POPOVER_SUPPORTED = 'popover' in HTMLElement.prototype || process.env.NODE_ENV === 'test';

export const safeMatch = (target: HTMLElement, selector: string): boolean =>
    safeCall(() => target.matches(selector))() ?? false;

export const safeQuery = (selector: string, scope: ParentNode = document): HTMLElement[] =>
    safeCall(() => Array.from(scope.querySelectorAll<HTMLElement>(selector)))() ?? [];

/** Duration (ms) to keep the top-layer considered poisoned after a foreign element
 * appeared above the guarded root, or left from there. Prevents timing attacks where
 * an attacker rapidly cycles an overlay in/out of the top-layer to create brief
 * windows where `ensureTopLevel` would otherwise pass (e.g. via a 1ms setInterval). */
const POISON_WINDOW_MS = 150;

/** Duration (ms) to keep an element considered covered after the last report of the browser.
 * Longer than `POISON_WINDOW_MS`: the browser only checks every 100ms, and does not report
 * a blinking overlay each time. A longer duration would refuse valid clicks on a toast, once
 * the page has closed a dialog. */
const OCCLUSION_WINDOW_MS = 1_000;

const MIN_VISIBLE_OPACITY = 0.9;

const isInTopLayer = (el: HTMLElement): boolean => safeMatch(el, ':modal') || safeMatch(el, ':popover-open');

/** Firefox ESR 115 regression: `:popover-open` selectors throw errors in content
 * script contexts due to incomplete CSS support. Using `safeQuery`, separately from
 * `:modal`, to gracefully handle these failures. */
const queryTopLayer = (scope: ParentNode): HTMLElement[] =>
    safeQuery(':popover-open', scope).concat(safeQuery(':modal', scope));

/** Prevents transparency popover clickjacking */
const isVisibleToUser = (element: HTMLElement): boolean => {
    const { opacity, visibility, filter, mixBlendMode } = getComputedStyle(element);
    if (visibility === 'hidden' || visibility === 'collapse') return false;
    const resolvedOpacity = parseFloat(opacity);
    if (Number.isFinite(resolvedOpacity) && resolvedOpacity < MIN_VISIBLE_OPACITY) return false;
    if (filter && filter !== 'none') return false;
    if (mixBlendMode && mixBlendMode !== 'normal') return false;
    return true;
};

type TopLayerManagerState = {
    /** The popover element currently being protected against overlay intrusions. */
    guard: MaybeNull<HTMLElement>;
    /** Timestamp (via `performance.now`) of the last detected intrusion above `guard`. */
    poisonedAt: number;
    /** Stops observing removals, and popovers in shadow roots. Only needed while armed */
    stopObserving: MaybeNull<() => void>;
};

/** Keeps track of elements in the top-layer via the `toggle` event. Uses
 * a Set internally to preserve insertion order. Remove once there is a
 * proper DOM API to get an ordered list of top-layer elements. */
export const TopLayerManager = (() => {
    const state: TopLayerManagerState = { guard: null, poisonedAt: -Infinity, stopObserving: null };
    const TOP_LAYER_ELS = new Set<HTMLElement>(queryTopLayer(document));
    const listeners = createListenerStore();

    const isAboveGuard = (el: HTMLElement): boolean => {
        const { guard } = state;
        if (!guard || el === guard || !TOP_LAYER_ELS.has(guard)) return false;
        const els = Array.from(TOP_LAYER_ELS);
        return els.indexOf(el) > els.indexOf(guard);
    };

    /** Poisons the guard when a foreign element leaves the top-layer above it, as
     * pages may hide their overlay right before a click is processed. */
    const untrackClosed = () =>
        TOP_LAYER_ELS.forEach((el) => {
            if (isInTopLayer(el)) return;
            if (isAboveGuard(el)) state.poisonedAt = performance.now();
            TOP_LAYER_ELS.delete(el);
        });

    /** Poisons the guard when a foreign element enters the top-layer above it.
     * The guard's own toggle event is never treated as an intrusion. */
    const track = (el: HTMLElement) => {
        TOP_LAYER_ELS.delete(el); /** Goes back on top if it was closed & opened again */
        TOP_LAYER_ELS.add(el);
        if (isAboveGuard(el)) state.poisonedAt = performance.now();
    };

    const onToggle = ({ target, isTrusted }: Event) => {
        if (!isTrusted) return; /** Pages could put the guard back on top of their overlay */
        untrackClosed();
        if (target && isHTMLElement(target) && isInTopLayer(target)) track(target);
    };

    /** Catches up on elements we got no `toggle` event for. When arming, these stay below
     * the guard, whose own `toggle` comes next. Later on, they end up above it whatever
     * the actual order: refusing an action is safer than allowing it. */
    const trackTopLayer = (scope: ParentNode) =>
        queryTopLayer(scope).forEach((el) => {
            if (el !== state.guard && !TOP_LAYER_ELS.has(el)) track(el);
        });

    /** Popovers in shadow roots cover the guard as well, but their `toggle` event never
     * leaves the root they are in. Elements removed while open do not get any: observe
     * these, in order to know when it happened. */
    const observeTrees = () => {
        state.stopObserving?.();
        const controller = new AbortController();
        const observer = new MutationObserver(untrackClosed);

        const observeTree = (tree: Document | ShadowRoot) => {
            observer.observe(tree, { childList: true, subtree: true });
            trackTopLayer(tree);
        };

        const observeRoot = (root: ShadowRoot) => {
            root.addEventListener('toggle', onToggle, { capture: true, signal: controller.signal });
            observeTree(root);
        };

        observeTree(document);
        shadowRegistry.roots.forEach(observeRoot);
        const unsubscribe = shadowRegistry.subscribe(observeRoot);

        state.stopObserving = () => {
            controller.abort();
            observer.disconnect();
            unsubscribe();
            state.stopObserving = null;
        };
    };

    return {
        connect: () => {
            listeners.addListener(document, 'toggle', onToggle, { capture: true });
        },

        disconnect: () => {
            listeners.removeAll();
            state.stopObserving?.();
        },

        /** Protects `guard`. Any top-layer element entering or leaving above it
         * will poison `ensureTopLevel` for `POISON_WINDOW_MS`. Call after opening
         * the popover so the guard's own toggle event is not treated as an intrusion. */
        arm: (guard: HTMLElement) => {
            untrackClosed();
            state.guard = guard;
            observeTrees();
            TOP_LAYER_ELS.add(guard); /** Pages can stop its `toggle` event */
            state.poisonedAt = -Infinity;
        },

        /** Disarms the guard when the protected popover closes. */
        disarm: () => {
            state.guard = null;
            state.stopObserving?.();
        },

        /** Ensures a given element is the top-most popover element. This should be
         * used to prevent popover clickjacking attacks where malicious sites could
         * use `pointer-events: none` to bypass standard detection methods
         * (`elementsAtPoint` doesn't detect elements with `pointer-events: none`). */
        ensureTopLevel: (element: HTMLElement): boolean => {
            if (POPOVER_SUPPORTED) {
                /** Do not only rely on events: pages may prevent these from reaching us */
                untrackClosed();
                [document, ...shadowRegistry.roots].forEach(trackTopLayer);

                /** Reject if the top-layer was recently contaminated. This catches
                 * timing attacks where an overlay is cycled out just before the
                 * user's click event is processed (see `POISON_WINDOW_MS`). */
                if (performance.now() - state.poisonedAt < POISON_WINDOW_MS) return false;

                /** Check in real time rather than trusting `TOP_LAYER_ELS`, which can be stale:
                 * a page removing the `popover` attribute takes the element out of the
                 * top-layer while it stays visible and clickable under page overlays */
                if (!safeMatch(element, ':popover-open')) return false;

                const popovers = TopLayerManager.elements;
                const rootIdx = popovers.findIndex(eq<HTMLElement>(element));
                if (rootIdx !== popovers.length - 1) return false;
            }

            /** Reject if the page CSS has visually suppressed the popover
             * while keeping it top-most and clickable */
            if (!isVisibleToUser(element)) return false;

            return true;
        },

        /** May still track elements which were removed while open */
        get elements() {
            return Array.from(TOP_LAYER_ELS).filter(isInTopLayer);
        },
    };
})();

/** Not in the DOM types yet */
type VisibilityOptions = { trackVisibility: boolean; delay: number };
type VisibilityEntry = IntersectionObserverEntry & { isVisible?: boolean };

type OcclusionGuardState = {
    covered: boolean;
    /** Only covered by one of our own elements when the browser reported it */
    expected: boolean;
    /** Timestamp (via `performance.now`) of the last report of `element` as covered */
    coveredAt: number;
};

export type OcclusionGuard = {
    observe: () => void;
    disconnect: () => void;
    isCovered: () => boolean;
};

/** Asks the browser if something is painted over an element. `TopLayerManager` needs `toggle`
 * events to know the order of popovers. Pages can stop these events, or open a popover from a
 * shadow root which we do not know. Use both: the browser can miss an overlay which blinks at
 * the same rate as its checks. `isExpected` tells if one of our own elements is over it.
 *
 * Chrome only: `isVisible` is `undefined` elsewhere, and the element is never reported as covered.
 * https://w3c.github.io/IntersectionObserver/#dom-intersectionobserverinit-trackvisibility */
export const createOcclusionGuard = (element: HTMLElement, isExpected = () => false): OcclusionGuard => {
    const state: OcclusionGuardState = { covered: false, expected: false, coveredAt: -Infinity };

    const onIntersection: IntersectionObserverCallback = (entries) => {
        const { isIntersecting, isVisible } = lastItem(entries) as VisibilityEntry;
        const covered = isIntersecting && isVisible === false;
        const expected = covered && isExpected();
        if ((covered && !expected) || (state.covered && !state.expected)) state.coveredAt = performance.now();
        state.covered = covered;
        state.expected = expected;
    };

    /** 100ms is the shortest delay allowed when tracking visibility */
    const options: IntersectionObserverInit & VisibilityOptions = { trackVisibility: true, delay: 100 };
    const observer = new IntersectionObserver(onIntersection, options);

    return {
        observe: () => observer.observe(element),
        disconnect: () => {
            observer.disconnect();
            state.covered = false;
            state.expected = false;
            state.coveredAt = -Infinity;
        },
        /** Pages can hide their overlay between the `mousedown` and the `click` */
        isCovered: () => {
            if (state.covered && !(state.expected && isExpected())) return true;
            return performance.now() - state.coveredAt < OCCLUSION_WINDOW_MS;
        },
    };
};

export const showPopover = safeCall((target: HTMLElement) => target.showPopover());
export const hidePopover = safeCall((target: HTMLElement) => target.hidePopover());

/** Finds the closest ancestor element that creates a modal context and captures focus */
export const getClosestModal = (target: HTMLElement) => getClosest(target, ':modal');

/** Returns the topmost modal element that's currently active in the document. `:modal` also
 * matches elements in fullscreen: some of these do not render their children, eg: `<video>` */
export const getActiveModal = () =>
    lastItem(TopLayerManager.elements.filter((el) => safeMatch(el, 'dialog:modal'))) ?? null;
