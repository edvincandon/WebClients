import { inputCandidateSelector, isShadowRoot, shadowRegistry } from '@protontech/autofill';

import { isProcessableInput } from '../detector/detector.utils';

type ShadowObserverOptions = {
    /** A new root has fields, or a root of interest is gone */
    onFieldsChange: () => void;
    /** Changes inside of a root are not visible from the document: these
     * need their own observers. The signal aborts once the root is gone. */
    onRootAdded: (root: ShadowRoot, signal: AbortSignal) => void;
};

export type ShadowObserver = {
    observe: () => void;
    destroy: () => void;
};

/** Roots with fields and their parent roots: a page can hide or show
 * a form from any of them */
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

export const createShadowObserver = ({ onFieldsChange, onRootAdded }: ShadowObserverOptions): ShadowObserver => {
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
            onRootAdded(root, controller.signal);
        });

        if (removed.length > 0 || added.some(hasNewFields)) onFieldsChange();
    };

    return {
        observe: () => shadowRegistry.start(onRegistryChange),
        destroy: () => {
            shadowRegistry.stop();
            observed.forEach((_, root) => unobserve(root));
        },
    };
};
