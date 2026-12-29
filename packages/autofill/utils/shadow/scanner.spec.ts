import { beforeEach, describe, expect, test, vi } from "vitest";

import { createHostScanner } from "./scanner";

const always = () => true;

describe("`createHostScanner`", () => {
  const onCandidate = vi.fn();
  const scanned = () => onCandidate.mock.calls.map(([el]) => (el as Element).localName);

  beforeEach(() => {
    document.body.innerHTML = "";
    onCandidate.mockReset();
  });

  test("should scan host candidates only", () => {
    document.body.innerHTML = "<x-login></x-login><form><input /><div></div></form>";
    const scanner = createHostScanner(onCandidate);
    scanner.add(document.body);
    scanner.process(always);
    expect(scanned()).toEqual(["x-login", "div"]);
    expect(scanner.pending).toBe(false);
  });

  test("should stop when out of time & resume where it left off", () => {
    document.body.innerHTML = "<div></div>".repeat(100);
    const scanner = createHostScanner(onCandidate);
    scanner.add(document.body);

    scanner.process(vi.fn(() => false).mockReturnValueOnce(true).mockReturnValueOnce(true));
    expect(onCandidate).toHaveBeenCalled();
    expect(onCandidate.mock.calls.length).toBeLessThan(100);
    expect(scanner.pending).toBe(true);

    scanner.process(always);
    expect(new Set(onCandidate.mock.calls.map(([el]) => el)).size).toBe(100);
    expect(onCandidate).toHaveBeenCalledTimes(100);
    expect(scanner.pending).toBe(false);
  });

  test("should skip elements which were removed before their turn", () => {
    const removed = document.createElement("section");
    removed.innerHTML = "<x-login></x-login>";
    const scanner = createHostScanner(onCandidate);
    scanner.add(removed);
    scanner.process(always);
    expect(onCandidate).not.toHaveBeenCalled();
    expect(scanner.pending).toBe(false);
  });

  test("should go on after an error", () => {
    document.body.innerHTML = "<form></form><x-login></x-login>";
    const form = document.querySelector("form")!;
    /** `<input name="querySelectorAll">` does this in browsers, not in happy-dom */
    Object.defineProperty(form, "querySelectorAll", { value: null });
    const scanner = createHostScanner(onCandidate);
    [form, document.body].forEach((el) => scanner.add(el));

    expect(() => scanner.process(always)).toThrow();
    scanner.process(always);
    expect(scanned()).toEqual(["x-login"]);
    expect(scanner.pending).toBe(false);
  });

  test("should support scans added along the way", () => {
    document.body.innerHTML = "<x-outer></x-outer>";
    const nested = document.body.appendChild(document.createElement("p"));
    nested.innerHTML = "<b></b>";

    const scanner = createHostScanner((el) => {
      onCandidate(el);
      if (el.localName === "x-outer") scanner.add(nested, "b");
    });

    scanner.add(document.body);
    scanner.process(always);
    expect(scanned()).toEqual(["x-outer", "p", "b"]);
  });
});
