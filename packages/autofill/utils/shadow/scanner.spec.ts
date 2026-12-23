import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createHostScanner } from "./scanner";

describe("`createHostScanner`", () => {
  const onCandidate = vi.fn();
  const scanned = () => onCandidate.mock.calls.map(([el]) => (el as Element).localName);

  /** Time only moves forward when a candidate is checked */
  let now = 0;

  beforeEach(() => {
    now = 0;
    document.body.innerHTML = "";
    onCandidate.mockReset().mockImplementation(() => now++);
    vi.spyOn(performance, "now").mockImplementation(() => now);
  });

  afterEach(() => vi.restoreAllMocks());

  test("should scan host candidates only", () => {
    document.body.innerHTML = "<x-login></x-login><form><input /><div></div></form>";
    const scanner = createHostScanner(onCandidate);
    scanner.add(document.body);
    scanner.process(Infinity);
    expect(scanned()).toEqual(["x-login", "div"]);
    expect(scanner.pending).toBe(false);
  });

  test("should stop when out of time & resume where it left off", () => {
    document.body.innerHTML = "<div></div>".repeat(100);
    const scanner = createHostScanner(onCandidate);
    scanner.add(document.body);

    scanner.process(10);
    expect(onCandidate.mock.calls.length).toBeLessThan(100);
    expect(scanner.pending).toBe(true);

    scanner.process(Infinity);
    expect(new Set(onCandidate.mock.calls.map(([el]) => el)).size).toBe(100);
    expect(onCandidate).toHaveBeenCalledTimes(100);
    expect(scanner.pending).toBe(false);
  });

  test("should support scans added along the way", () => {
    document.body.innerHTML = "<x-outer></x-outer>";
    const nested = document.createElement("section");
    nested.innerHTML = "<x-inner></x-inner>";

    const scanner = createHostScanner((el) => {
      onCandidate(el);
      if (el.localName === "x-outer") scanner.add(nested);
    });

    scanner.add(document.body);
    scanner.process(Infinity);
    expect(scanned()).toEqual(["x-outer", "x-inner"]);
  });
});
