/** Share of the CPU we allow ourselves: the longer a slice took, the longer we wait
 * for the next. Going through a burst may use more, before it gets out of hand. */
const CPU_SHARE = 0.02;
const CPU_SHARE_BURST = 0.1;

const MIN_DELAY_MS = 16;
const MAX_DELAY_MS = 200;
const IDLE_TIMEOUT_MS = 250;

type IdleSchedulerOptions = {
  /** Returns `true` if there is some work left */
  runSlice: () => boolean;
  isBurst: () => boolean;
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

/** Runs work in slices, one at a time, when the page is idle */
export const createIdleScheduler = ({ runSlice, isBurst }: IdleSchedulerOptions): IdleScheduler => {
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
    const delay = state.duration / (isBurst() ? CPU_SHARE_BURST : CPU_SHARE);
    state.timer = setTimeout(onTimer, Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, delay)));
  };

  /** May be called by the slice itself: must not schedule the next one */
  const destroy = () => {
    state.destroyed = true;
    if (state.timer !== null) clearTimeout(state.timer);
    if (state.idle !== null) cancelIdleCallback(state.idle);
  };

  return { schedule, destroy };
};
