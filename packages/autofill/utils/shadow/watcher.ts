/** Finds shadow roots attached to elements which are already in the page.
 *
 * `attachShadow` triggers no mutation and no event. But a visible
 * form takes space, so we watch the size of the elements likely to get a root later:
 * custom elements without one & empty containers. Their number is limited. A missed
 * root is found when the user hovers or focuses its host. */

import { composedParent } from "../shadow-dom";
import { isCustomElementName, isMountPoint } from "./hosts";

/** Every resize of a watched element costs a check: keep this bounded. Custom & built-in elements
 * are counted apart, so that a page full of components cannot starve mount points. */
const MAX_WATCHED_PER_KIND = 128;
/** When one custom element gets its root, the registry checks
 * all the others of that tag: a few samples are enough. */
const MAX_WATCHED_PER_TAG = 4;

export type HostWatcher = {
  watch: (el: HTMLElement) => void;
  unwatch: (el: HTMLElement) => void;
  prune: () => void;
  destroy: () => void;
};

type HostWatcherState = {
  /** Watched element -> its parent when it was added */
  parentByCandidate: Map<HTMLElement, HTMLElement | null>;
  candidatesByParent: Map<HTMLElement, Set<HTMLElement>>;
  tags: Map<string, number>;
  customCount: number;
};

/** Parents are watched as well: `ResizeObserver` never fires on
 * inline elements, the default for custom elements. */
export const createHostWatcher = (onResize: (candidates: Iterable<HTMLElement>) => void): HostWatcher => {
  const state: HostWatcherState = { parentByCandidate: new Map(), candidatesByParent: new Map(), tags: new Map(), customCount: 0 };

  const observer = new ResizeObserver((entries) => {
    const resized = new Set<HTMLElement>();

    for (const entry of entries) {
      const target = entry.target as HTMLElement;
      if (state.parentByCandidate.has(target)) resized.add(target);
      state.candidatesByParent.get(target)?.forEach((el) => resized.add(el));
    }

    if (resized.size > 0) onResize(resized);
  });

  const hasCapacityFor = (el: HTMLElement) => {
    if (!isCustomElementName(el.localName)) return state.parentByCandidate.size - state.customCount < MAX_WATCHED_PER_KIND;
    return state.customCount < MAX_WATCHED_PER_KIND && (state.tags.get(el.localName) ?? 0) < MAX_WATCHED_PER_TAG;
  };

  const updateCounts = (el: HTMLElement, inc: 1 | -1) => {
    if (!isCustomElementName(el.localName)) return;
    state.customCount += inc;
    state.tags.set(el.localName, (state.tags.get(el.localName) ?? 0) + inc);
  };

  /** An element can be watched both as a candidate and as the parent of another */
  const release = (el: HTMLElement) => {
    if (!state.parentByCandidate.has(el) && !state.candidatesByParent.has(el)) observer.unobserve(el);
  };

  const unwatch = (el: HTMLElement) => {
    const parent = state.parentByCandidate.get(el);
    if (parent === undefined) return;

    state.parentByCandidate.delete(el);
    updateCounts(el, -1);
    release(el);

    if (parent) {
      const watchedChildren = state.candidatesByParent.get(parent);
      watchedChildren?.delete(el);
      if (watchedChildren?.size === 0) state.candidatesByParent.delete(parent);
      release(parent);
    }
  };

  const watch = (el: HTMLElement) => {
    const parent = composedParent(el);
    if (state.parentByCandidate.has(el)) {
      if (state.parentByCandidate.get(el) === parent) return;
      unwatch(el); /** Moved: watch the new parent, not the former one */
    }

    if (!hasCapacityFor(el)) return;
    state.parentByCandidate.set(el, parent);
    updateCounts(el, 1);
    observer.observe(el);

    if (parent) {
      const watchedChildren = state.candidatesByParent.get(parent) ?? new Set();
      state.candidatesByParent.set(parent, watchedChildren.add(el));
      observer.observe(parent);
    }
  };

  return {
    watch,
    unwatch,
    prune: () => {
      /** Built-in elements are only worth watching as long as they are empty */
      const isStale = (el: HTMLElement) => !el.isConnected || !(isCustomElementName(el.localName) || isMountPoint(el));
      Array.from(state.parentByCandidate.keys()).filter(isStale).forEach(unwatch);
    },
    destroy: () => observer.disconnect(),
  };
};
