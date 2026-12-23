import { inputCandidateSelector, isShadowRoot, shadowRegistry } from '@protontech/autofill';

import { isProcessableInput } from '../detector/detector.utils';

type ShadowObserverOptions = {
    /** Fields were found in a new root, or removed along with a known one */
    onChange: () => void;
    /** Changes inside of a root are not visible from the document: these
     * need their own observers. The signal aborts once the root is gone. */
    onRoot: (root: ShadowRoot, signal: AbortSignal) => void;
};

export type ShadowObserver = {
    observe: () => void;
    destroy: () => void;
};

/** Roots with fields, along with the ones these are nested in: hiding
 * or showing a form may be done from any of its parent roots */
const getRootsOfInterest = (): Set<ShadowRoot> => {
    const roots = new Set<ShadowRoot>();

    const add = (root: Node) => {
        if (!isShadowRoot(root) || roots.has(root)) return;
        roots.add(root);
        add(root.host.getRootNode());
    };

    shadowRegistry.fieldRoots.forEach(add);
    return roots;
};

const hasNewFields = (root: ShadowRoot): boolean =>
    Array.from(root.querySelectorAll<HTMLElement>(inputCandidateSelector)).some(isProcessableInput);

export const createShadowObserver = ({ onChange, onRoot }: ShadowObserverOptions): ShadowObserver => {
    const observed = new Map<ShadowRoot, AbortController>();

    const unobserve = (root: ShadowRoot) => {
        observed.get(root)?.abort();
        observed.delete(root);
    };

    const onRegistryChange = () => {
        const roots = getRootsOfInterest();
        const added = Array.from(roots).filter((root) => !observed.has(root));
        const removed = Array.from(observed.keys()).filter((root) => !roots.has(root));

        removed.forEach(unobserve);
        added.forEach((root) => {
            const controller = new AbortController();
            observed.set(root, controller);
            onRoot(root, controller.signal);
        });

        if (removed.length > 0 || added.some(hasNewFields)) onChange();
    };

    return {
        observe: () => shadowRegistry.start(onRegistryChange),
        destroy: () => {
            shadowRegistry.stop();
            observed.forEach((_, root) => unobserve(root));
        },
    };
};
