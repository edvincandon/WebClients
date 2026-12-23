import {
    getIgnoredParent,
    getParentFormPrediction,
    isPrediction,
    isShadowRoot,
    removeClassifierFlags,
    removeProcessedFlag,
} from '@protontech/autofill';
import debounce from 'lodash/debounce';

import { TopLayerManager } from '@proton/pass/utils/dom/popover';
import { isHTMLElement, isInputElement } from '@proton/pass/utils/dom/predicates';
import { debounceBuffer } from '@proton/pass/utils/fp/control';
import { createListenerStore } from '@proton/pass/utils/listener/factory';
import { logger } from '@proton/pass/utils/logger';
import type { Subscriber } from '@proton/pass/utils/pubsub/factory';
import { createPubSub } from '@proton/pass/utils/pubsub/factory';

import {
    hasProcessableFields,
    hasProcessableNodes,
    isAddedNodeOfInterest,
    isNodeOfInterest,
    isParentOfInterest,
    isProcessableInput,
    isRemovedNodeOfInterest,
} from '../detector/detector.utils';
import { createShadowObserver } from './client.shadow';

type PageObserverState = {
    idle: boolean;
    /* mutations counter for sanity checks: a loop in
     * one of the observed trees must not affect the others */
    staleMutationsCount: WeakMap<MutationObserver, number>;
};

const INPUT_ATTRIBUTES = ['type', 'id', 'name'];
const ATTRIBUTES_FILTER = ['style', 'class', ...INPUT_ATTRIBUTES];

const getObserverConfig = (attributeFilter: string[]): MutationObserverInit => ({
    childList: true,
    subtree: true,
    attributeFilter,
    attributes: true,
    attributeOldValue: true,
});

export type ClientObserver = {
    observe: () => void;
    destroy: () => void;
    subscribe: (fn: Subscriber<ClientObserverEvent>, options?: { once?: true }) => () => void;
};

export type ClientObserverEvent = { type: 'mutation'; reason: string } | { type: 'event'; event: Event };

export const createClientObserver = (mainFrame: boolean): ClientObserver => {
    const pubsub = createPubSub<ClientObserverEvent>();
    const listeners = createListenerStore();
    const state: PageObserverState = {
        idle: true,
        staleMutationsCount: new WeakMap(),
    };

    /* If a new field was added to a currently ignored form :
     * reset all detection flags: the classification result
     * may change (ie: dynamic form recycling) */
    const onNewField = (target?: HTMLElement) => {
        const ignored = getIgnoredParent(target);
        if (ignored) removeClassifierFlags(ignored, { preserveIgnored: false });
    };

    /* If a field was deleted from a currently detected form :
     * reset all detection flags: the classification result
     * may change (ie: dynamic form recycling) */
    const onDeletedField = (target?: HTMLElement) => {
        const detected = target && isPrediction(target) ? target : getParentFormPrediction(target);
        if (detected) removeClassifierFlags(detected, { preserveIgnored: false });
    };

    /** DOM Mutation Observer for Form Detection:
     * Tracks mutations in `document.body` & shadow roots of interest to identify form changes
     * using heuristics. Observer configured to detect:
     * - New/deleted fields or forms (including unprocessed ones)
     * - Attribute changes on nodes of interest
     * - Dynamic input type changes that may affect detectors
     * - Auto-adjusts config to prevent mutation loops */
    const onMutation = (root: Node) => (mutations: MutationRecord[], observer: MutationObserver) => {
        const triggerFormChange = mutations.some((mutation) => {
            if (mutation.type === 'childList') {
                state.staleMutationsCount.set(observer, 0);

                /** Skip irrelevant mutation targets early */
                const inRoot = isShadowRoot(mutation.target);
                if (!inRoot && !isParentOfInterest(mutation.target)) return false;

                /** A shadow root is not an element: use its host */
                const target = (inRoot ? mutation.target.host : mutation.target) as HTMLElement;

                const deletedFields = Array.from(mutation.removedNodes).some(isRemovedNodeOfInterest);
                const addedFields = Array.from(mutation.addedNodes).some(isAddedNodeOfInterest);

                if (addedFields) onNewField(target);
                if (deletedFields) onDeletedField(target);

                return addedFields || deletedFields;
            }

            if (mutation.type === 'attributes') {
                /** Skip irrelevant nodes early */
                if (!isNodeOfInterest(mutation.target)) return false;

                const { oldValue, attributeName, target } = mutation;
                const current = attributeName ? target?.getAttribute(attributeName) : null;

                if (isInputElement(mutation.target)) {
                    /** Handle changes to attributes of input elements that weren't initially tracked.
                     * For example: a form might be initially filtered out because it had no tracked
                     * fields, but a change to an input's 'type' attribute could make it trackable.
                     * IE: account.proton.me/mail/filters modal forms */
                    const fieldChange = Boolean(attributeName && INPUT_ATTRIBUTES.includes(attributeName));
                    if (fieldChange) removeProcessedFlag(target);
                    return fieldChange;
                }

                const stale = oldValue !== null && oldValue === current;
                const staleCount = stale ? (state.staleMutationsCount.get(observer) ?? 0) + 1 : 0;
                state.staleMutationsCount.set(observer, staleCount);

                /** If we've detected 25 consecutive attribute mutations without changes,
                 * it suggests a potential loop scenario with the MutationObserver. In such
                 * cases, we filter out the specific attribute from further observation to
                 * prevent the loop from continuing. This is a precautionary measure to address
                 * certain configurations that can trigger mutation observer loops */
                if (staleCount > 25) {
                    const config = getObserverConfig(ATTRIBUTES_FILTER.filter((attr) => attr !== attributeName));
                    observer.disconnect();
                    observer.observe(root, config);
                }

                return hasProcessableFields(target);
            }

            return false;
        });

        if (triggerFormChange) void pubsub.publish({ type: 'mutation', reason: 'DomMutation' });
    };

    /** Detect forms after DOM transitions:
     * Debounced listener on `document.body` & shadow roots of interest triggers detection filter
     * when transitions complete. Helps identify forms that may have
     * been filtered out by initial ML pass. Only processes if unhandles
     * nodes exist, with optimized batching (full scan if batch >= 10) */
    const onTransitionEnd = debounceBuffer<Event, HTMLElement>(
        (targets) => {
            /** Avoid blocking render */
            requestAnimationFrame(() => {
                const trigger = ((): boolean => {
                    /** For large batches: check the full document as we
                     * may be dealing with a complex page transition */
                    if (targets.length >= 15 && hasProcessableNodes(document.body)) return true;

                    /** Else check each transition target for processable
                     * nodes. Early exits on first match. */
                    for (const target of targets) {
                        try {
                            /** Exit early if body scan found nothing */
                            if (hasProcessableNodes(target)) return true;
                            else if (target === document.body) return false;
                        } catch {}
                    }

                    return false;
                })();

                if (trigger) pubsub.publish({ type: 'mutation', reason: 'TransitionEnd' });
            });
        },
        /** Filter targets to relevant elements before subtree check */
        ({ target }: Event) => (target && isParentOfInterest(target) ? target : false),
        250,
        { leading: true }
    );

    /** Fallback detection trigger for inputs missed by other detection triggers
     * (page load, DOM mutations, transitions). Only processes valid, unprocessed
     * inputs that aren't explicitly ignored. */
    const onFocusIn = ({ target }: Event) => {
        if (target && isHTMLElement(target)) {
            if (isProcessableInput(target)) {
                onNewField(target); /** Form may have been flagged as hidden */
                void pubsub.publish({ type: 'mutation', reason: 'FocusIn' });
            }
        }
    };

    const onResize = debounce((event: Event) => pubsub.publish({ type: 'event', event }), 150);
    const onEvent = (event: Event) => pubsub.publish({ type: 'event', event });

    /** Observe shadow roots with fields like the document */
    const onShadowRoot = (root: ShadowRoot, signal: AbortSignal) => {
        onNewField(root.host as HTMLElement); /** Form may have been ignored for its lack of fields */

        const observer = new MutationObserver(onMutation(root));
        observer.observe(root, getObserverConfig(ATTRIBUTES_FILTER));
        signal.addEventListener('abort', () => observer.disconnect());

        root.addEventListener('transitionend', onTransitionEnd, { signal });
        root.addEventListener('animationend', onTransitionEnd, { signal });
        root.addEventListener('focusin', onFocusIn, { signal });
    };

    const shadowObserver = createShadowObserver({
        onFieldsChange: () => pubsub.publish({ type: 'mutation', reason: 'ShadowRoot' }),
        onRootAdded: onShadowRoot,
    });

    const observe = () => {
        if (state.idle) {
            logger.debug('[PageObserver] watching for changes..');
            state.idle = false;
            listeners.addObserver(document.body, onMutation(document.body), getObserverConfig(ATTRIBUTES_FILTER));
            listeners.addListener(document.body, 'transitionend', onTransitionEnd);
            listeners.addListener(document.body, 'animationend', onTransitionEnd);
            listeners.addListener(document.body, 'focusin', onFocusIn);

            /** Setup global listeners that may be re-used */
            listeners.addListener(window, 'focus', onEvent);
            listeners.addListener(window, 'blur', onEvent);

            /** Sub-frames may have deferred initialization */
            if (!mainFrame) listeners.addListener(window, 'resize', onResize);

            shadowObserver.observe();
            TopLayerManager.connect();
        }
    };

    const destroy = () => {
        logger.debug('[PageObserver] Destroyed');
        pubsub.unsubscribe();
        listeners.removeAll();
        onTransitionEnd.cancel();
        TopLayerManager.disconnect();
        shadowObserver.destroy();
        state.idle = true;
    };

    return {
        observe,
        destroy,
        subscribe: (subscriber, options) => {
            const unsub = pubsub.subscribe((reason) => {
                void subscriber(reason);
                if (options?.once) unsub();
            });

            return unsub;
        },
    };
};
