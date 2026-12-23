import { inputCandidateSelector } from "../../constants/selectors";
import { getOpenShadowRoot, getShadowRoot, isCustomTag, isHostTag, isMountPoint, kCustomHostSelector, kHostSelector } from "./hosts";
import type { MutationQueue } from "./mutations";
import { createMutationQueue } from "./mutations";
import { createHostScanner } from "./scanner";
import { createIdleScheduler } from "./scheduler";
import { createHostWatcher } from "./watcher";

/** A native query cannot be interrupted: slices may last a bit longer */
const SLICE_MS = 4;
/** Constant mutations would starve scans otherwise */
const MIN_SCAN_MS = 1;
const PRUNE_DELAY_MS = 500;

/** Above this many pending mutations, scanning the page again is cheaper */
const MAX_PENDING_MUTATIONS = 4_096;
const BURST_MUTATIONS = 1_000;

/** Small subtrees are scanned on the spot, nested roots included up to this depth */
const SMALL_SUBTREE = 32;
const MAX_SYNC_DEPTH = 8;

const INTERACTION_EVENTS = ["pointerover", "focusin"];
const LISTENER_OPTIONS = { capture: true, passive: true };

const LIGHT_OBSERVER_CONFIG = { childList: true, subtree: true };
/** `type` may turn a hidden input into a candidate. Already
 * handled by the client observer outside of shadow roots. */
const SHADOW_OBSERVER_CONFIG = { childList: true, subtree: true, attributeFilter: ["type"] };

type ShadowTracker = {
  roots: Set<ShadowRoot>;
  fieldRoots: Set<ShadowRoot>;
  destroy: () => void;
};

type ShadowTrackerOptions = {
  onUpdate: () => void;
  onFieldsChange: () => void;
};

type ShadowTrackerState = {
  /** Nested roots being scanned */
  depth: number;
  /** Roots which may have gained or lost fields */
  dirty: Set<ShadowRoot>;
  resized: Set<HTMLElement>;
  /** Trees to scan again, after giving up on their mutations */
  stale: Set<Document | ShadowRoot>;
  pruneTimer: ReturnType<typeof setTimeout> | null;
};

const createShadowTracker = ({ onUpdate, onFieldsChange }: ShadowTrackerOptions): ShadowTracker => {
  const roots = new Set<ShadowRoot>();
  const fieldRoots = new Set<ShadowRoot>();
  const state: ShadowTrackerState = { depth: 0, dirty: new Set(), resized: new Set(), stale: new Set(), pruneTimer: null };

  const checkHost = (el: Element, { openOnly } = { openOnly: false }) => {
    const tag = el.localName;
    if (!isHostTag(tag)) return;

    const host = el as HTMLElement;
    const root = openOnly ? getOpenShadowRoot(host) : getShadowRoot(host);
    if (root) return addRoot(root);
    if (!openOnly && (isCustomTag(tag) || isMountPoint(host))) watcher.watch(host);
  };

  const scanSubtree = (scope: ParentNode) => {
    const hosts = scope.querySelectorAll(kHostSelector);
    if (hosts.length > SMALL_SUBTREE || state.depth >= MAX_SYNC_DEPTH) return scanner.add(scope, kHostSelector, hosts);

    state.depth++;
    hosts.forEach((el) => checkHost(el));
    state.depth--;
  };

  const addRoot = (root: ShadowRoot) => {
    onUpdate(); /** A known host may also have been moved to another tree */
    if (roots.has(root)) return;

    roots.add(root);
    state.dirty.add(root);
    watcher.unwatch(root.host as HTMLElement);
    shadowObserver.observe(root, SHADOW_OBSERVER_CONFIG);
    /** Moving between two elements of a same root never leaves that root */
    INTERACTION_EVENTS.forEach((type) => root.addEventListener(type, onInteraction, LISTENER_OPTIONS));
    scanSubtree(root);
  };

  const removeRoot = (root: ShadowRoot) => {
    INTERACTION_EVENTS.forEach((type) => root.removeEventListener(type, onInteraction, LISTENER_OPTIONS));
    [roots, fieldRoots, state.dirty, state.stale].forEach((set) => set.delete(root));
  };

  /** Mutations do not tell which roots were removed along with their host */
  const prune = () => {
    const count = fieldRoots.size;
    state.pruneTimer = null;
    watcher.prune();
    roots.forEach((root) => !root.host.isConnected && removeRoot(root));
    onUpdate();
    if (fieldRoots.size !== count) onFieldsChange();
  };

  const markDirty = (target: Node) => {
    const root = target.getRootNode() as ShadowRoot;
    if (roots.has(root)) state.dirty.add(root);
  };

  /** Returns `true` if any of the dirty roots had or has fields */
  const updateFieldRoots = (): boolean => {
    let changed = false;
    if (state.dirty.size > 0) onUpdate();

    state.dirty.forEach((root) => {
      const hadFields = fieldRoots.delete(root);
      const hasFields = root.querySelector(inputCandidateSelector) !== null;
      if (hasFields) fieldRoots.add(root);
      changed = changed || hadFields || hasFields;
    });

    state.dirty.clear();
    return changed;
  };

  const processResized = () => {
    const upgraded = new Set<string>();

    state.resized.forEach((el) => {
      if (!el.isConnected) return;
      checkHost(el);
      if (isCustomTag(el.localName) && getShadowRoot(el)) upgraded.add(CSS.escape(el.localName));
    });

    state.resized.clear();
    if (upgraded.size === 0) return;

    /** Only a few elements per tag are watched: when one of these
     * gets its root, all the others most likely did as well */
    const selector = Array.from(upgraded).join(",");
    [document, ...roots].forEach((tree) => scanner.add(tree, selector));
  };

  const getMutationCount = () => lightMutations.size + shadowMutations.size;

  const dropMutations = () => {
    if (lightMutations.size > MAX_PENDING_MUTATIONS) {
      lightMutations.clear();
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

  const runSlice = (): boolean => {
    const until = performance.now() + SLICE_MS;

    processResized();
    dropMutations();
    scanStaleTrees();
    lightMutations.process(until);
    shadowMutations.process(until);
    scanner.process(Math.max(until, performance.now() + MIN_SCAN_MS));

    if (updateFieldRoots()) onFieldsChange();
    return scanner.pending || getMutationCount() > 0 || state.stale.size > 0;
  };

  /** Constant time on purpose: the page may be in the middle of a burst */
  const onMutation = (queue: MutationQueue) => (records: MutationRecord[]) => {
    queue.push(records);
    state.pruneTimer ??= setTimeout(prune, PRUNE_DELAY_MS);
    scheduler.schedule();
  };

  /** Fallback for roots attached without any visible change of layout. When the
   * event comes from a root, the target is the host in the tree of the listener. */
  const onInteraction = ({ target }: Event) => {
    if (target instanceof Element) checkHost(target);
    if (state.dirty.size > 0) scheduler.schedule();
  };

  const onResize = (hosts: Iterable<HTMLElement>) => {
    for (const el of hosts) state.resized.add(el);
    scheduler.schedule();
  };

  const onAdded = (el: Element) => {
    checkHost(el);
    if (el.firstElementChild) scanSubtree(el);
  };

  const lightMutations = createMutationQueue({ onAdded });
  const shadowMutations = createMutationQueue({ onAdded, onTarget: markDirty });
  const scanner = createHostScanner(checkHost);
  const watcher = createHostWatcher(onResize);
  const scheduler = createIdleScheduler({ runSlice, isBurst: () => scanner.pending || getMutationCount() > BURST_MUTATIONS });

  /** Observe the root element rather than the body, which pages may replace */
  const lightObserver = new MutationObserver(onMutation(lightMutations));
  const shadowObserver = new MutationObserver(onMutation(shadowMutations));
  lightObserver.observe(document.documentElement, LIGHT_OBSERVER_CONFIG);
  INTERACTION_EVENTS.forEach((type) => document.addEventListener(type, onInteraction, LISTENER_OPTIONS));

  /** Custom elements first & synchronously: these should be known by the
   * first detection run. Then go through everything else when idle. */
  scanner.add(document, kCustomHostSelector);
  scanner.process(performance.now() + SLICE_MS);
  scanner.add(document);
  updateFieldRoots();
  fieldRoots.forEach((root) => state.dirty.add(root)); /** notify about these as well */
  scheduler.schedule();

  return {
    roots,
    fieldRoots,
    destroy: () => {
      if (state.pruneTimer !== null) clearTimeout(state.pruneTimer);
      INTERACTION_EVENTS.forEach((type) => document.removeEventListener(type, onInteraction, LISTENER_OPTIONS));
      scheduler.destroy();
      lightObserver.disconnect();
      shadowObserver.disconnect();
      watcher.destroy();
      roots.forEach(removeRoot);
    },
  };
};

export type ShadowRegistry = {
  /** Changes along with the sets below, for consumers to refresh what they derived from these */
  readonly version: number;
  /** Every known shadow root, closed & nested included */
  readonly roots: ReadonlySet<ShadowRoot>;
  /** Shadow roots with at least one input candidate of their own */
  readonly fieldRoots: ReadonlySet<ShadowRoot>;
  /** `onChange` is called when a root with fields was added, removed, or had
   * its content changed. Always asynchronous, also for the ones found on start. */
  start: (onChange: () => void) => void;
  stop: () => void;
};

type ShadowRegistryState = {
  tracker: ShadowTracker | null;
  version: number;
};

const NO_ROOTS: ReadonlySet<ShadowRoot> = new Set();

/** Keeps track of the shadow roots of a frame, driven by page changes: reading from
 * it is free, detection never has to look for roots. Relies on nothing the page can
 * see or tamper with, `attachShadow` is left untouched. Inert until started. */
export const createShadowRegistry = (): ShadowRegistry => {
  const state: ShadowRegistryState = { tracker: null, version: 0 };
  const onUpdate = () => state.version++;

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
    start: (onChange) => {
      stop();
      state.tracker = createShadowTracker({ onUpdate, onFieldsChange: onChange });
    },
    stop,
  };
};

/** One per frame, shared between the detectors & the content-script. The latter owns
 * its lifecycle. Not a cache: must not be cleared between two detection runs. */
export const shadowRegistry = createShadowRegistry();
