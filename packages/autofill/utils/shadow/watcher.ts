import { isCustomTag } from "./hosts";

/** Every resize of a watched element costs a check: keep this bounded. Slots
 * are split so that a page full of components cannot starve mount points. */
const MAX_WATCHED_CUSTOM = 128;
const MAX_WATCHED_PLAIN = 128;
const MAX_WATCHED_PER_TAG = 4;

export type HostWatcher = {
  watch: (el: HTMLElement) => void;
  unwatch: (el: HTMLElement) => void;
  prune: () => void;
  destroy: () => void;
};

type HostWatcherState = {
  /** Watched element -> its parent when it was added */
  hosts: Map<HTMLElement, HTMLElement | null>;
  parents: Map<HTMLElement, Set<HTMLElement>>;
  tags: Map<string, number>;
  customCount: number;
};

/** `attachShadow` triggers no mutation when called on an element already in the
 * page. But a visible field needs a box: watch the size of elements which may get
 * a root later. Parents are watched as well, as `ResizeObserver` never fires on
 * inline elements, the default for custom elements. */
export const createHostWatcher = (onResize: (hosts: Iterable<HTMLElement>) => void): HostWatcher => {
  const state: HostWatcherState = { hosts: new Map(), parents: new Map(), tags: new Map(), customCount: 0 };

  const observer = new ResizeObserver((entries) => {
    const resized = new Set<HTMLElement>();

    for (const entry of entries) {
      const target = entry.target as HTMLElement;
      if (state.hosts.has(target)) resized.add(target);
      state.parents.get(target)?.forEach((el) => resized.add(el));
    }

    if (resized.size > 0) onResize(resized);
  });

  const hasSlot = (el: HTMLElement) => {
    if (!isCustomTag(el.localName)) return state.hosts.size - state.customCount < MAX_WATCHED_PLAIN;
    return state.customCount < MAX_WATCHED_CUSTOM && (state.tags.get(el.localName) ?? 0) < MAX_WATCHED_PER_TAG;
  };

  const updateSlots = (el: HTMLElement, inc: 1 | -1) => {
    if (!isCustomTag(el.localName)) return;
    state.customCount += inc;
    state.tags.set(el.localName, (state.tags.get(el.localName) ?? 0) + inc);
  };

  /** An element can be watched both as a host and as the parent of another */
  const release = (el: HTMLElement) => {
    if (!state.hosts.has(el) && !state.parents.has(el)) observer.unobserve(el);
  };

  const watch = (el: HTMLElement) => {
    if (state.hosts.has(el) || !hasSlot(el)) return;

    const parent = el.parentElement;
    state.hosts.set(el, parent);
    updateSlots(el, 1);
    observer.observe(el);

    if (parent) {
      const siblings = state.parents.get(parent) ?? new Set();
      state.parents.set(parent, siblings.add(el));
      observer.observe(parent);
    }
  };

  const unwatch = (el: HTMLElement) => {
    const parent = state.hosts.get(el);
    if (parent === undefined) return;

    state.hosts.delete(el);
    updateSlots(el, -1);
    release(el);

    if (parent) {
      const siblings = state.parents.get(parent);
      siblings?.delete(el);
      if (siblings?.size === 0) state.parents.delete(parent);
      release(parent);
    }
  };

  return {
    watch,
    unwatch,
    prune: () => {
      for (const el of Array.from(state.hosts.keys())) if (!el.isConnected) unwatch(el);
    },
    destroy: () => {
      observer.disconnect();
      state.hosts.clear();
      state.parents.clear();
      state.tags.clear();
      state.customCount = 0;
    },
  };
};
