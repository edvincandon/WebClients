import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { MAX_INDEXED_ROOTS } from "../../constants/heuristics";
import { attachShadowRoot, startRegistry, stubIdleCallback } from "../../tests/dom";
import { getHostSelector, getIndex, hasShadowContent, isFieldHost } from "./host-index";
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

    const { roots } = getIndex()!;
    expect(roots.size).toBe(MAX_INDEXED_ROOTS);
    expect(roots.has(login)).toBe(true);
  });

  test("should check a root again only after it changed", async () => {
    const icon = create("x-icon");
    const root = attachShadowRoot(icon, "<svg></svg>");
    const querySelector = vi.spyOn(root, "querySelector");
    const getChecks = () => querySelector.mock.calls.filter(([selector]) => selector.includes("iframe")).length;
    document.body.replaceChildren(icon);
    startRegistry();

    expect(getIndex()).toBe(null);
    const other = create("x-other");
    attachShadowRoot(other, "<svg></svg>");
    document.body.append(other);
    await vi.waitFor(() => expect(shadowRegistry.roots.size).toBe(2));
    expect(getIndex()).toBe(null);
    expect(getChecks()).toBe(1);

    root.append(create("button"));
    await vi.waitFor(() => expect(getIndex()?.roots.has(icon)).toBe(true));
    expect(getChecks()).toBe(2);
  });

  /** Hosts would keep a removed page in memory */
  test("`hasShadowContent` should forget hosts once there are no roots", () => {
    const host = create("x-label");
    attachShadowRoot(host, "<b>Email</b>");
    document.body.replaceChildren(host);
    startRegistry();
    expect(hasShadowContent(document.body)).toBe(true);

    shadowRegistry.stop();
    const querySelectorAll = vi.spyOn(document.body, "querySelectorAll");
    expect([host, document.body].map(hasShadowContent)).toEqual([false, false]);
    expect(querySelectorAll).not.toHaveBeenCalled();
    querySelectorAll.mockRestore();
  });

  test("`isFieldHost` should only match hosts which lead to a field", () => {
    const [app, icon] = [create("x-app"), create("x-icon")];
    const login = attachShadowRoot(app, "<x-login></x-login>").querySelector("x-login")!;
    attachShadowRoot(login, '<input type="email" />');
    attachShadowRoot(icon, "<button>Buy</button>");
    document.body.replaceChildren(app, icon);
    startRegistry();
    expect([app, login, icon, document.body].map(isFieldHost)).toEqual([true, true, false, false]);

    shadowRegistry.stop();
    expect(isFieldHost(app)).toBe(false);
  });
});
