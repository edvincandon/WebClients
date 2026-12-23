import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { MAX_INDEXED_ROOTS } from "../../constants/heuristics";
import { attachShadowRoot, startRegistry, stubIdleCallback } from "../../tests/dom";
import { getHostSelector, getIndex } from "./host-index";
import { shadowRegistry } from "./registry";

const create = (tag: string, id = "") => Object.assign(document.createElement(tag), { id });
const createMany = (count: number, fn: (idx: number) => Element) => Array.from({ length: count }, (_, idx) => fn(idx));

describe("`getHostSelector`", () => {
  test("should use ids, then classes for built-in elements", () => {
    const card = Object.assign(document.createElement("section"), { className: "card large" });
    expect(getHostSelector([create("div", "app"), card, create("main")])).toBe("div#app,section.card,main");
  });

  test("should only use tag names when there are too many", () => {
    expect(getHostSelector(createMany(7, (idx) => create("div", `app-${idx}`)))).toBe("div");
  });

  test("should not count custom elements: these only have their tag name", () => {
    const hosts = createMany(20, (idx) => create(`x-${idx}`)).concat(create("div", "app"));
    expect(getHostSelector(hosts).split(",")).toContain("div#app");
  });
});

describe("`getIndex`", () => {
  beforeAll(stubIdleCallback);
  afterEach(() => shadowRegistry.stop());
  afterAll(() => vi.unstubAllGlobals());

  test("should limit the number of roots, and keep the ones with fields", () => {
    const hosts = createMany(MAX_INDEXED_ROOTS + 10, () => create("x-card"));
    hosts.forEach((host) => attachShadowRoot(host, "<button>Buy</button>"));
    const login = create("x-login");
    attachShadowRoot(login, '<input type="email" />');
    document.body.replaceChildren(...hosts, login);
    startRegistry();

    const { roots } = getIndex("button")!;
    expect(roots.size).toBe(MAX_INDEXED_ROOTS);
    expect(roots.has(login)).toBe(true);
  });
});
