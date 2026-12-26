/** Decides when the registry can work, to limit its effect on the page.
 *
 * Work runs in short slices when the page is idle. A longer slice gives a longer delay
 * before the next one, up to 200ms. Knows nothing about shadow roots. */

/** Items to process between two reads of the clock, which also have a cost */
export const CHUNK_SIZE = 32;

/** Share of the time spent working, which sets the delay between two slices: a 4ms slice
 * is followed by 40ms of rest. Needed on pages which never stop changing: without any rest,
 * these cost 5 times more on Firefox. */
const DUTY_CYCLE = 0.1;

/** At least one frame. At most a delay which still feels instant, after any slice */
const MIN_DELAY_MS = 16;
const MAX_DELAY_MS = 200;
/** The page may never be idle */
const IDLE_TIMEOUT_MS = 250;

type IdleSchedulerOptions = {
  /** Returns `true` if there is some work left */
  runSlice: () => boolean;
};

type IdleSchedulerState = {
  destroyed: boolean;
  /** Duration of the last slice */
  duration: number;
  idle: number | null;
  timer: ReturnType<typeof setTimeout> | null;
};

export type IdleScheduler = {
  schedule: () => void;
  destroy: () => void;
};

export const createIdleScheduler = ({ runSlice }: IdleSchedulerOptions): IdleScheduler => {
  const state: IdleSchedulerState = { destroyed: false, duration: 0, idle: null, timer: null };

  const onIdle = () => {
    state.idle = null;
    const start = performance.now();
    const pending = runSlice();
    state.duration = performance.now() - start;
    if (pending) schedule();
  };

  const onTimer = () => {
    state.timer = null;
    state.idle = requestIdleCallback(onIdle, { timeout: IDLE_TIMEOUT_MS });
  };

  const schedule = () => {
    if (state.destroyed || state.timer !== null || state.idle !== null) return;
    const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, state.duration / DUTY_CYCLE));
    state.timer = setTimeout(onTimer, delay);
  };

  /** May be called by the slice itself: must not schedule the next one */
  const destroy = () => {
    state.destroyed = true;
    if (state.timer !== null) clearTimeout(state.timer);
    if (state.idle !== null) cancelIdleCallback(state.idle);
  };

  return { schedule, destroy };
};
