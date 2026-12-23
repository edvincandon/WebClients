import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createIdleScheduler } from "./scheduler";

describe("`createIdleScheduler`", () => {
  let duration = 0;
  let pending = false;

  const runSlice = vi.fn(() => {
    vi.setSystemTime(Date.now() + duration);
    return pending;
  });

  const create = () => createIdleScheduler({ runSlice });

  /** Delay before the next slice, once the first one has run */
  const getNextDelay = () => {
    pending = true;
    create().schedule();
    vi.advanceTimersByTime(16);
    expect(runSlice).toHaveBeenCalledTimes(1);

    let delay = 0;
    while (runSlice.mock.calls.length < 2 && delay < 1_000) {
      vi.advanceTimersByTime(1);
      delay++;
    }
    return delay;
  };

  beforeEach(() => {
    [duration, pending] = [0, false];
    runSlice.mockClear();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestIdleCallback", (fn: () => void) => (fn(), 1));
    vi.stubGlobal("cancelIdleCallback", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("should run a single slice, no matter how many times it is scheduled", () => {
    const scheduler = create();
    for (let i = 0; i < 10; i++) scheduler.schedule();
    vi.advanceTimersByTime(1_000);
    expect(runSlice).toHaveBeenCalledTimes(1);
  });

  test("should wait longer after a slow slice", () => {
    duration = 4;
    expect(getNextDelay()).toBe(40); /** 10% of the time */
  });

  test("should never wait for too long", () => {
    duration = 50;
    expect(getNextDelay()).toBe(200);
  });

  test("should not schedule again when destroyed by the slice itself", () => {
    const scheduler = createIdleScheduler({ runSlice: () => (scheduler.destroy(), runSlice(), true) });
    scheduler.schedule();
    vi.advanceTimersByTime(1_000);
    expect(runSlice).toHaveBeenCalledTimes(1);
  });
});
