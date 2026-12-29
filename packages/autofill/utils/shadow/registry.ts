/** The list of the shadow roots of a frame, and of the roots with fields.
 *
 * This is the entry point: detection reads from this list and never searches the page.
 * Brings the other files together:
 *
 *   page changes -> `mutations.ts` --+
 *   start        -> `scanner.ts` ----+--> roots --> detection runs again
 *   resizes      -> `watcher.ts` ----+              when fields are involved
 *   focus ---------------------------+
 *
 * `scheduler.ts` decides when this runs.
 *
 * Patching `attachShadow` would report each root right away, but we do not:
 * - A content-script has its own JS globals. A patch from there never sees the calls of the
 *   page: it must be injected in the page itself, in every frame and before any other script
 * - The page can detect such a patch, undo it, or break because of it
 * - The patch must send roots to the content-script: the page could listen, or send its own
 * - Roots declared in HTML (`<template shadowrootmode>`) never call `attachShadow`
 * Instead, a few late roots are only found when they get the focus. */

import { inputCandidateSelector } from "../../constants/selectors";
import { isCustomElementName, isOwnHost, isValidShadowHostName, kCustomElementSelector, readShadowRoot } from "./hosts";
import type { MutationQueue } from "./mutations";
import { createMutationQueue } from "./mutations";
import { createHostScanner } from "./scanner";
import { createIdleScheduler, createTimeBudget } from "./scheduler";
import { createHostWatcher } from "./watcher";

/** A quarter of a frame, the rest is for the page. A native query
 * cannot be interrupted: slices may last a bit longer. */
const SLICE_MS = 4;
/** Removed roots can be reported late: prune them in one batch */
const PRUNE_DELAY_MS = 500;

/** Above this many pending mutations, drop them and scan the trees again. Limits the memory
 * they use, and leaves time for scans on pages which add more than we can process. */
const MAX_PENDING_MUTATIONS = 4_096;

const DOCUMENT_OBSERVER_CONFIG = { childList: true, subtree: true };
/** Same as the document, and changes to the `type` of inputs: a hidden input may become a field, and
 * its root a root with fields. The document does not need it: we only track the fields of roots. */
const SHADOW_OBSERVER_CONFIG = { childList: true, subtree: true, attributeFilter: ["type"] };

interface ShadowTracker {
  /** Every known root */
  roots: Set<ShadowRoot>;
  /** The ones with at least one field */
  fieldRoots: Set<ShadowRoot>;
  destroy: () => void;
}

interface ShadowTrackerOptions {
  /** A root was found */
  onRootAdded: (root: ShadowRoot) => void;
  /** The sets of the tracker changed, or the content of `root` if there is one */
  onUpdate: (root?: ShadowRoot) => void;
  /** A root with fields was added, removed or changed */
  onFieldsChange: () => void;
}

type ShadowTrackerState = {
  /** Roots which may have gained or lost fields */
  dirty: Set<ShadowRoot>;
  /** Watched elements whose size changed: these may have a root now */
  resized: Set<HTMLElement>;
  /** Trees to scan again, because their mutations were dropped */
  stale: Set<Document | ShadowRoot>;
  /** Set while a cleanup of removed roots is planned */
  pruneTimer: ReturnType<typeof setTimeout> | null;
};

const createShadowTracker = ({ onRootAdded, onUpdate, onFieldsChange }: ShadowTrackerOptions): ShadowTracker => {
  const roots = new Set<ShadowRoot>();
  const fieldRoots = new Set<ShadowRoot>();
  const state: ShadowTrackerState = { dirty: new Set(), resized: new Set(), stale: new Set(), pruneTimer: null };

  /** Every element found goes through here. Tracks its root. With no root, watches custom
   * elements: these can get one later. The element may be gone since it was found. */
  const processCandidate = (el: Element) => {
    const tag = el.localName;
    if (!isValidShadowHostName(tag) || isOwnHost(el)) return;

    const host = el as HTMLElement;
    const root = readShadowRoot(host);
    if (!root && !isCustomElementName(tag)) return;
    if (!host.isConnected) return;
    if (root) addRoot(root);
    else watcher.watch(host);
  };

  const addRoot = (root: ShadowRoot) => {
    if (roots.has(root)) return;
    onUpdate();

    roots.add(root);
    state.dirty.add(root); /** `updateFieldRoots` will tell if it has fields */
    watcher.unwatch(root.host as HTMLElement);
    shadowObserver.observe(root, SHADOW_OBSERVER_CONFIG);
    /** When the focus moves within a root, the event does not leave it */
    root.addEventListener("focusin", onFocusIn, true);
    scanner.add(root);
    onRootAdded(root);
  };

  const removeRoot = (root: ShadowRoot) => {
    root.removeEventListener("focusin", onFocusIn, true);
    [roots, fieldRoots, state.dirty, state.stale].forEach((set) => set.delete(root));
  };

  /** Mutations do not tell which roots were removed along with their host */
  const prune = () => {
    const count = fieldRoots.size;
    state.pruneTimer = null;
    watcher.prune();
    const removed = Array.from(roots).filter((root) => !root.host.isConnected);
    removed.forEach(removeRoot);
    if (removed.length > 0) onUpdate();
    if (fieldRoots.size !== count) onFieldsChange();
  };

  /** Something changed in the root of `target`: look for fields again in this slice */
  const markDirty = (target: Node) => {
    const root = target.getRootNode() as ShadowRoot;
    if (roots.has(root)) state.dirty.add(root);
  };

  /** Returns `true` if any of the dirty roots had or has fields */
  const updateFieldRoots = (): boolean => {
    let changed = false;

    state.dirty.forEach((root) => {
      onUpdate(root);
      const hadFields = fieldRoots.has(root);
      const hasFields = root.querySelector(inputCandidateSelector) !== null;
      /** Do not move a root which still has fields: only the first ones are searched, see `MAX_INDEXED_ROOTS` */
      if (hasFields) fieldRoots.add(root);
      else fieldRoots.delete(root);
      changed = changed || hadFields || hasFields;
    });

    state.dirty.clear();
    return changed;
  };

  /** Candidates whose size changed may have been given a root */
  const processResized = () => {
    const attachedTags = new Set<string>();

    state.resized.forEach((el) => {
      if (!el.isConnected) return;
      processCandidate(el);
      if (readShadowRoot(el)) attachedTags.add(CSS.escape(el.localName));
    });

    state.resized.clear();
    if (attachedTags.size === 0) return;

    /** Only a few elements per tag are watched: when one of these
     * gets its root, all the others most likely did as well */
    const selector = Array.from(attachedTags).join(",");
    [document, ...roots].forEach((tree) => scanner.add(tree, selector));
  };

  /** Too many pending mutations: drop them, and scan their trees again
   * when the current scans are done. */
  const handleOverflow = () => {
    if (documentMutations.size > MAX_PENDING_MUTATIONS) {
      documentMutations.clear();
      state.stale.add(document);
    }

    if (shadowMutations.size > MAX_PENDING_MUTATIONS) {
      new Set(shadowMutations.clear().map(({ target }) => target)).forEach(markDirty);
      state.dirty.forEach((root) => state.stale.add(root));
    }
  };

  /** Wait for current scans to finish: these
   * would never end if constantly restarted */
  const scanStaleTrees = () => {
    if (scanner.pending) return;
    state.stale.forEach((tree) => scanner.add(tree));
    state.stale.clear();
  };

  /** All of the work happens here, `scheduler` decides when. Returns `true` if some is left */
  const runSlice = (): boolean => {
    const hasTime = createTimeBudget(SLICE_MS);

    /** 1. Usually nothing to do: never interrupted */
    processResized();
    handleOverflow();
    scanStaleTrees();

    /** 2. New mutations, while there is time */
    documentMutations.process(hasTime);
    shadowMutations.process(hasTime);

    /** 3. Pending scans */
    scanner.process(hasTime);

    /** 4. Call the detectors only for changes to fields */
    if (updateFieldRoots()) onFieldsChange();
    return scanner.pending || documentMutations.size > 0 || shadowMutations.size > 0 || state.stale.size > 0;
  };

  /** Constant time on purpose: the page may be in the middle of a burst */
  const onMutation = (queue: MutationQueue) => (records: MutationRecord[]) => {
    queue.push(records);
    if (roots.size > 0 || watcher.size > 0) state.pruneTimer ??= setTimeout(prune, PRUNE_DELAY_MS);
    scheduler.schedule();
  };

  /** Fallback for late roots which the watcher misses, eg: on a built-in element.
   * `pointerover` would find these sooner, but runs on every hover of every page.
   * When the event comes from a root, the target is the host in the tree of the listener. */
  const onFocusIn = ({ target }: Event) => {
    if (target instanceof HTMLElement) processCandidate(target);
    if (state.dirty.size > 0) scheduler.schedule();
  };

  const onResize = (candidates: Iterable<HTMLElement>) => {
    for (const el of candidates) state.resized.add(el);
    scheduler.schedule();
  };

  const onAdded = (el: Element) => {
    processCandidate(el);
    if (el.firstElementChild) scanner.add(el);
  };

  const documentMutations = createMutationQueue({ onAdded });
  const shadowMutations = createMutationQueue({ onAdded, onTarget: markDirty });
  const scanner = createHostScanner(processCandidate);
  const watcher = createHostWatcher(onResize);
  const scheduler = createIdleScheduler({ runSlice });

  /** Observe `documentElement`, not `body`: pages can replace `body` */
  const documentObserver = new MutationObserver(onMutation(documentMutations));
  const shadowObserver = new MutationObserver(onMutation(shadowMutations));
  documentObserver.observe(document.documentElement, DOCUMENT_OBSERVER_CONFIG);
  document.addEventListener("focusin", onFocusIn, true);

  /** Scan custom elements first and synchronously, so that the first detection
   * run knows them. Scan the rest when idle. */
  scanner.add(document, kCustomElementSelector);
  scanner.process(createTimeBudget(SLICE_MS));
  scanner.add(document);
  updateFieldRoots();
  fieldRoots.forEach((root) => state.dirty.add(root)); /** notify about these as well */
  scheduler.schedule();

  return {
    roots,
    fieldRoots,
    destroy: () => {
      if (state.pruneTimer !== null) clearTimeout(state.pruneTimer);
      document.removeEventListener("focusin", onFocusIn, true);
      scheduler.destroy();
      documentObserver.disconnect();
      shadowObserver.disconnect();
      watcher.destroy();
      roots.forEach(removeRoot);
    },
  };
};

export interface ShadowRegistry {
  /** Changes along with the sets below, for consumers to refresh what they derived from these */
  readonly version: number;
  /** Every known shadow root, closed & nested included */
  readonly roots: ReadonlySet<ShadowRoot>;
  /** Shadow roots with at least one input candidate of their own */
  readonly fieldRoots: ReadonlySet<ShadowRoot>;
  /** `version` when the content of a root last changed */
  getRootVersion: (root: ShadowRoot) => number;
  /** `onFieldsChange` is called when a root with fields was added, removed, or had
   * its content changed. Always asynchronous, also for the ones found on start. */
  start: (onFieldsChange: () => void) => void;
  /** Forgets all roots. Subscribers are kept */
  stop: () => void;
  /** `onRootAdded` is called with every root found from now on. Returns the unsubscribe function */
  subscribe: (onRootAdded: (root: ShadowRoot) => void) => () => void;
}

type ShadowRegistryState = {
  /** `null` when stopped */
  tracker: ShadowTracker | null;
  /** Never reset, so that a value is never used twice */
  version: number;
  /** Root -> `version` when its content last changed */
  rootVersions: WeakMap<ShadowRoot, number>;
  /** Called with every new root */
  subscribers: Set<(root: ShadowRoot) => void>;
};

const NO_ROOTS: ReadonlySet<ShadowRoot> = new Set();

/** Inert until started */
const createShadowRegistry = (): ShadowRegistry => {
  const state: ShadowRegistryState = { tracker: null, version: 0, rootVersions: new WeakMap(), subscribers: new Set() };

  const onUpdate = (root?: ShadowRoot) => {
    state.version++;
    if (root) state.rootVersions.set(root, state.version);
  };

  const onRootAdded = (root: ShadowRoot) => state.subscribers.forEach((notify) => notify(root));

  const stop = () => {
    state.tracker?.destroy();
    state.tracker = null;
    onUpdate();
  };

  return {
    get version() {
      return state.version;
    },
    get roots() {
      return state.tracker?.roots ?? NO_ROOTS;
    },
    get fieldRoots() {
      return state.tracker?.fieldRoots ?? NO_ROOTS;
    },
    getRootVersion: (root) => state.rootVersions.get(root) ?? 0,
    start: (onFieldsChange) => {
      stop();
      state.tracker = createShadowTracker({ onRootAdded, onUpdate, onFieldsChange });
    },
    stop,
    subscribe: (subscriber) => {
      state.subscribers.add(subscriber);
      return () => state.subscribers.delete(subscriber);
    },
  };
};

/** One per frame, shared by the detectors and the content-script. The content-script
 * starts and stops it. Not a cache: must not be cleared between two detection runs. */
export const shadowRegistry = createShadowRegistry();
