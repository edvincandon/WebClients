import { isShadowRoot, shadowRegistry } from '@protontech/autofill/utils/shadow';

import lastItem from '@proton/utils/lastItem';
import noop from '@proton/utils/noop';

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
 * appeared above the guard, or left from there. Prevents timing attacks where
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
    /** Stops observing overlays, in the page & in shadow roots. Only needed while armed */
    stopObserving: MaybeNull<() => void>;
};

/** Keeps track of elements in the top-layer via the `toggle` event. Uses
 * a Set internally to preserve insertion order. Remove once there is a
 * proper DOM API to get an ordered list of top-layer elements. */
export const TopLayerManager = (() => {
    const state: TopLayerManagerState = { guard: null, poisonedAt: -Infinity, stopObserving: null };
    const TOP_LAYER_ELS = new Set<HTMLElement>(queryTopLayer(document));
    const listeners = createListenerStore();
    /** Elements removed while open do not get any `toggle` event: this tells when it happened */
    const removalObserver = new MutationObserver(() => untrackClosed());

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

    /** Any of the trees an element is in can remove it, along with a host */
    const observeRemoval = (el: Element) => {
        const root = el.getRootNode();
        removalObserver.observe(root, { childList: true, subtree: true });
        if (isShadowRoot(root)) observeRemoval(root.host);
    };

    /** Poisons the guard when a foreign element enters the top-layer above it.
     * The guard's own toggle event is never treated as an intrusion. */
    const track = (el: HTMLElement) => {
        TOP_LAYER_ELS.delete(el); /** Goes back on top if it was closed & opened again */
        TOP_LAYER_ELS.add(el);
        if (!isAboveGuard(el)) return;
        state.poisonedAt = performance.now();
        observeRemoval(el);
    };

    const onToggle = ({ target, isTrusted }: Event) => {
        if (!isTrusted) return; /** Pages could put the guard back on top of their overlay */
        untrackClosed();
        if (target && isHTMLElement(target) && isInTopLayer(target)) track(target);
    };

    /** Catches up on elements we got no `toggle` event for. When arming, these stay below
     * the guard, which is added right after. Later on, they end up above it whatever
     * the actual order: refusing an action is safer than allowing it. */
    const trackTopLayer = (scope: ParentNode) =>
        queryTopLayer(scope).forEach((el) => {
            if (el !== state.guard && !TOP_LAYER_ELS.has(el)) track(el);
        });

    /** Popovers in shadow roots cover the guard as well, but their
     * `toggle` event never leaves the root they are in. */
    const observeTrees = () => {
        state.stopObserving?.();
        const controller = new AbortController();

        const observeRoot = (root: ShadowRoot) => {
            root.addEventListener('toggle', onToggle, { capture: true, signal: controller.signal });
            trackTopLayer(root);
        };

        trackTopLayer(document);
        shadowRegistry.roots.forEach(observeRoot);
        const unsubscribe = shadowRegistry.subscribe(observeRoot);

        state.stopObserving = () => {
            controller.abort();
            removalObserver.disconnect();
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
         * the popover so the guard's own toggle event is not treated as an intrusion. Only
         * call when it was just opened: it is considered on top of everything else. */
        arm: (guard: HTMLElement) => {
            untrackClosed();
            TOP_LAYER_ELS.delete(guard); /** Its last position, if the page stopped the `toggle` event */
            state.guard = guard;
            observeTrees();
            TOP_LAYER_ELS.add(guard);
            state.poisonedAt = -Infinity;
        },

        /** Disarms the guard when the protected popover closes. */
        disarm: () => {
            state.guard = null;
            state.stopObserving?.();
        },

        /** Whether an element is protected and still open */
        isGuarding: (element: HTMLElement): boolean => state.guard === element && safeMatch(element, ':popover-open'),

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

        /** Bottom to top. Removed elements stay in the set until the next check: leave these out */
        get elements() {
            return Array.from(TOP_LAYER_ELS).filter(isInTopLayer);
        },
    };
})();

/** Not in the DOM types yet */
type VisibilityOptions = { trackVisibility: boolean; delay: number };
type VisibilityEntry = IntersectionObserverEntry & { isVisible?: boolean };

/** Chrome only: the property does not exist elsewhere */
const OCCLUSION_SUPPORTED =
    typeof IntersectionObserverEntry !== 'undefined' && 'isVisible' in IntersectionObserverEntry.prototype;

type OcclusionDetectorState = {
    /** `unknown` until the browser reports the element as visible: about 100ms after it opens.
     * `expected` when only one of our own elements was over it. */
    status: 'unknown' | 'visible' | 'covered' | 'expected';
    /** Timestamp (via `performance.now`) of the last report of `element` as covered */
    coveredAt: number;
};

export interface OcclusionDetector {
    /** Call as soon as the element opens */
    observe: () => void;
    /** Forgets everything about the element */
    disconnect: () => void;
    /** Whether the browser confirmed that nothing is over the element. Always `true` if it cannot tell */
    isUncovered: () => boolean;
}

/** Asks the browser if something is painted over an element. `TopLayerManager` needs `toggle`
 * events to know the order of popovers. Pages can stop these events, or open a popover from a
 * shadow root which we do not know. Use both: the browser can miss an overlay which blinks at
 * the same rate as its checks. `isExpected` tells if one of our own elements is over it.
 *
 * The element and its parents must not have any `opacity`, `filter`, etc. not even in an animation:
 * the browser never reports these as visible.
 * https://w3c.github.io/IntersectionObserver/#dom-intersectionobserverinit-trackvisibility */
export const createOcclusionDetector = (element: HTMLElement, isExpected = () => false): OcclusionDetector => {
    if (!OCCLUSION_SUPPORTED) return { observe: noop, disconnect: noop, isUncovered: () => true };

    const state: OcclusionDetectorState = { status: 'unknown', coveredAt: -Infinity };

    const getStatus = ({ isIntersecting, isVisible }: VisibilityEntry): OcclusionDetectorState['status'] => {
        if (!isIntersecting) return 'unknown'; /** Out of the viewport */
        if (isVisible) return 'visible';
        return isExpected() ? 'expected' : 'covered';
    };

    /** Several at once if the page was blocking the main thread */
    const processReports = (entries: VisibilityEntry[]) =>
        entries.forEach((entry) => {
            const status = getStatus(entry);
            if (status === 'covered' || state.status === 'covered') state.coveredAt = performance.now();
            state.status = status;
        });

    /** 100ms is the shortest delay allowed when tracking visibility */
    const options: IntersectionObserverInit & VisibilityOptions = { trackVisibility: true, delay: 100 };
    const observer = new IntersectionObserver(processReports, options);

    return {
        observe: () => observer.observe(element),
        disconnect: () => {
            observer.disconnect();
            state.status = 'unknown';
            state.coveredAt = -Infinity;
        },
        isUncovered: () => {
            processReports(observer.takeRecords()); /** Delivered late when the page is busy */
            if (state.status === 'unknown' || state.status === 'covered') return false;
            /** Our own element is gone, but something else may be there as well: the
             * browser only reports changes, wait for it to be visible again */
            if (state.status === 'expected' && !isExpected()) return false;
            /** Pages can hide their overlay between the `mousedown` and the `click` */
            return performance.now() - state.coveredAt >= OCCLUSION_WINDOW_MS;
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
