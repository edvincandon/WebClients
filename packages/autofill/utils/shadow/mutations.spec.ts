import { beforeEach, describe, expect, test, vi } from "vitest";

import { createMutationQueue } from "./mutations";

const always = () => true;

describe("`createMutationQueue`", () => {
  const onAdded = vi.fn();
  const onTarget = vi.fn();

  const append = (tag: string, parent: Element = document.body) => parent.appendChild(document.createElement(tag));
  const record = (target: Node, ...addedNodes: Node[]) => ({ target, addedNodes }) as unknown as MutationRecord;
  const added = () => onAdded.mock.calls.map(([el]) => el);

  beforeEach(() => {
    document.body.innerHTML = "";
    onAdded.mockReset();
    onTarget.mockReset();
  });

  test("should not read anything until processed", () => {
    const queue = createMutationQueue({ onAdded });
    const target = vi.fn(() => document.body);
    queue.push([Object.defineProperty({ addedNodes: [] }, "target", { get: target }) as unknown as MutationRecord]);
    expect(target).not.toHaveBeenCalled();
    expect(queue.size).toBe(1);

    queue.process(always);
    expect(target).toHaveBeenCalled();
    expect(queue.size).toBe(0);
  });

  test("should stop when out of time, then process the rest", () => {
    const queue = createMutationQueue({ onAdded });
    queue.push(Array.from({ length: 100 }, () => record(document.body, append("div"))));
    queue.process(vi.fn(() => false).mockReturnValueOnce(true));
    const { length } = added();
    expect(length).toBeGreaterThan(0);
    expect(length).toBeLessThan(100);

    queue.process(always);
    expect(added()).toEqual(Array.from(document.body.children));
  });

  test("should skip text & elements removed since", () => {
    const queue = createMutationQueue({ onAdded });
    const removed = append("div");
    removed.remove();
    const el = append("div");
    queue.push([record(document.body, document.createTextNode("text"), removed, el)]);
    queue.process(always);
    expect(added()).toEqual([el]);
  });

  test("should skip elements already visited through a parent", () => {
    const queue = createMutationQueue({ onAdded });
    const parent = append("section");
    const child = append("div", parent);
    queue.push([record(document.body, parent), record(parent, child)]);
    queue.process(always);
    expect(added()).toEqual([parent]);
  });

  test("should not skip elements added after a visit of the parent", () => {
    const queue = createMutationQueue({ onAdded });
    const parent = append("section");
    append("p", parent);
    queue.push([record(document.body, parent)]);
    queue.process(always);

    const late = append("div", parent);
    queue.push([record(parent, late)]);
    queue.process(always);
    expect(added()).toEqual([parent, late]);
  });

  test("should report each target once in a burst", () => {
    const queue = createMutationQueue({ onAdded, onTarget });
    queue.push(Array.from({ length: 50 }, () => record(document.body)));
    queue.process(always);
    expect(onTarget).toHaveBeenCalledTimes(1);
  });

  test("should not process a chunk twice after an error", () => {
    const queue = createMutationQueue({ onAdded });
    queue.push(Array.from({ length: 100 }, () => record(document.body, append("div"))));
    onAdded.mockImplementationOnce(() => {
      throw new Error();
    });

    expect(() => queue.process(always)).toThrow();
    queue.process(always);
    expect(queue.size).toBe(0);
    expect(added()).toContain(document.body.lastElementChild);
  });

  test("should return unread records when cleared", () => {
    const queue = createMutationQueue({ onAdded });
    const records = [record(document.body, append("div")), record(document.body, append("p"))];
    queue.push(records);
    expect(queue.clear()).toEqual(records);
    expect(queue.size).toBe(0);
    queue.process(always);
    expect(onAdded).not.toHaveBeenCalled();
  });
});
