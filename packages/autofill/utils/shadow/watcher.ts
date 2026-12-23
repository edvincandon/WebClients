/** Finds shadow roots attached to custom elements which are already in the page.
 *
 * `attachShadow` triggers no mutation and no event. But a visible form takes space: when it
 * is rendered in a new root, the size of the host changes. So we watch the size of custom
 * elements which have no root yet:
 *
 *   registry finds a custom element without a root -> `watch`
 *   its size changes -> `onResize` -> registry looks for a root again -> `unwatch` if any
 *
 * Built-in elements are not watched: this would cost something on every page, for a rare case.
 * Their late roots, and any other missed one, are found when the host gets the focus. */

import { composedParent } from "../shadow-dom";

/** Every resize of a watched element costs a check: limit their number */
const MAX_WATCHED = 128;
/** Pages repeat the same component, eg: 100 `<x-card>`. These usually get their root together:
 * when one does, the registry checks all the others of that tag. Watching a few is enough. */
const MAX_WATCHED_PER_TAG = 4;

export interface HostWatcher {
  /** Number of candidates, without their parents */
  readonly size: number;
  /** Ignored when there are too many already */
  watch: (el: HTMLElement) => void;
  /** No effect if the element is not watched */
  unwatch: (el: HTMLElement) => void;
  /** Stops watching elements which were removed */
  prune: () => void;
  /** Stops watching everything */
  destroy: () => void;
}

type HostWatcherState = {
  /** Watched element -> its parent when it was added */
  parentByCandidate: Map<HTMLElement, HTMLElement | null>;
  /** The other way around, to find the candidates of a resized parent */
  candidatesByParent: Map<HTMLElement, Set<HTMLElement>>;
  /** Tag name -> number of elements watched, see `MAX_WATCHED_PER_TAG` */
  tags: Map<string, number>;
};

/** Parents are watched as well: `ResizeObserver` never fires on
 * inline elements, the default for custom elements. */
export const createHostWatcher = (onResize: (candidates: Iterable<HTMLElement>) => void): HostWatcher => {
  const state: HostWatcherState = { parentByCandidate: new Map(), candidatesByParent: new Map(), tags: new Map() };

  const observer = new ResizeObserver((entries) => {
    const resized = new Set<HTMLElement>();

    for (const entry of entries) {
      const target = entry.target as HTMLElement;
      if (state.parentByCandidate.has(target)) resized.add(target);
      state.candidatesByParent.get(target)?.forEach((el) => resized.add(el));
    }

    if (resized.size > 0) onResize(resized);
  });

  const getTagCount = (el: HTMLElement) => state.tags.get(el.localName) ?? 0;
  const hasCapacityFor = (el: HTMLElement) => state.parentByCandidate.size < MAX_WATCHED && getTagCount(el) < MAX_WATCHED_PER_TAG;

  /** An element can be watched both as a candidate and as the parent of another */
  const release = (el: HTMLElement) => {
    if (!state.parentByCandidate.has(el) && !state.candidatesByParent.has(el)) observer.unobserve(el);
  };

  const unwatch = (el: HTMLElement) => {
    const parent = state.parentByCandidate.get(el);
    if (parent === undefined) return;

    state.parentByCandidate.delete(el);
    state.tags.set(el.localName, getTagCount(el) - 1);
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
    state.tags.set(el.localName, getTagCount(el) + 1);
    observer.observe(el);

    if (parent) {
      const watchedChildren = state.candidatesByParent.get(parent) ?? new Set();
      state.candidatesByParent.set(parent, watchedChildren.add(el));
      observer.observe(parent);
    }
  };

  return {
    get size() {
      return state.parentByCandidate.size;
    },
    watch,
    unwatch,
    prune: () =>
      Array.from(state.parentByCandidate.keys())
        .filter((el) => !el.isConnected)
        .forEach(unwatch),
    destroy: () => observer.disconnect(),
  };
};
