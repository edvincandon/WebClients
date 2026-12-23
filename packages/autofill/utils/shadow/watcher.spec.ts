import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { mockResizeObserver } from "../../tests/dom";
import type { HostWatcher } from "./watcher";
import { createHostWatcher } from "./watcher";

describe("`createHostWatcher`", () => {
  const { observers, watched, resize } = mockResizeObserver();
  const onResize = vi.fn();
  let watcher: HostWatcher;

  const create = (tag: string, parent: Element = document.body) => parent.appendChild(document.createElement(tag));

  beforeEach(() => {
    document.body.innerHTML = "";
    observers.clear();
    onResize.mockClear();
    watcher = createHostWatcher(onResize);
  });

  afterAll(() => vi.unstubAllGlobals());

  test("should report every candidate of a resized parent", () => {
    const parent = create("section");
    const candidates = [create("x-a", parent), create("x-b", parent)];
    candidates.forEach(watcher.watch);
    resize(parent);
    expect(Array.from(onResize.mock.calls[0][0])).toEqual(candidates);
  });

  test("should bound the number of elements for a tag, custom & built-in elements", () => {
    const count = (tag: string) => watched().filter((el) => el.localName === tag).length;
    for (let i = 0; i < 10; i++) watcher.watch(create("x-card"));
    for (let i = 0; i < 300; i++) watcher.watch(create("p"));
    for (let i = 0; i < 300; i++) watcher.watch(create(`x-${i}`));
    expect(count("x-card")).toBe(4);
    expect(count("p")).toBe(128);
    expect(watched().length).toBe(128 + 128 + 1); /** and their parent */
  });

  test("should free capacity once unwatched", () => {
    const candidates = Array.from({ length: 5 }, () => create("x-card"));
    candidates.forEach(watcher.watch);
    expect(watched().includes(candidates[4])).toBe(false);
    watcher.unwatch(candidates[0]);
    watcher.watch(candidates[4]);
    expect(watched().includes(candidates[4])).toBe(true);
  });

  test("should keep watching a parent as long as it is needed", () => {
    const parent = create("div");
    const candidates = [create("x-a", parent), create("x-b", parent)];
    candidates.forEach(watcher.watch);

    watcher.unwatch(candidates[0]);
    expect(watched().includes(parent)).toBe(true);
    watcher.unwatch(candidates[1]);
    expect(watched().includes(parent)).toBe(false);
  });

  test("should keep watching a candidate which is no longer needed as a parent", () => {
    const outer = create("x-outer");
    const inner = create("x-inner", outer);
    [outer, inner].forEach(watcher.watch);
    watcher.unwatch(inner);
    expect(watched().includes(outer)).toBe(true);
  });

  test("should release removed elements", () => {
    const parent = create("section");
    watcher.watch(create("x-a", parent));
    parent.remove();
    watcher.prune();
    expect(watched().length).toBe(0);
  });

  test("should release built-in elements once filled, custom ones may still get a root", () => {
    const candidates = [create("div"), create("x-a")];
    candidates.forEach(watcher.watch);
    candidates.forEach((el) => create("p", el));
    watcher.prune();
    expect(candidates.map((el) => watched().includes(el))).toEqual([false, true]);
  });

  test("should follow elements to their new parent", () => {
    const [from, to] = [create("section"), create("section")];
    const host = create("x-a", from);
    watcher.watch(host);
    to.append(host);
    watcher.watch(host);
    expect([from, to].map((el) => watched().includes(el))).toEqual([false, true]);
  });
});
