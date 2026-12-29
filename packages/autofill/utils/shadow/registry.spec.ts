import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, mockResizeObserver, stubIdleCallback } from "../../tests/dom";
import type { addOwnHost } from "./hosts";
import type { ShadowRegistry } from "./registry";

const LOGIN = '<input type="email" /><input type="password" />';

const closedRoots = new WeakMap<Element, ShadowRoot>();

const attach = (host: Element, html: string, mode: ShadowRootMode = "closed") => {
  const root = attachShadowRoot(host, html, mode);
  closedRoots.set(host, root);
  return root;
};

const openOrClosedShadowRoot = vi.fn((el: Element) => closedRoots.get(el) ?? null);

const append = (tag: string, parent: ParentNode = document.body) => {
  const el = document.createElement(tag);
  parent.append(el);
  return el;
};

/** Only the timers: slices still read the actual clock */
const settle = (ms = 300) => vi.advanceTimersByTimeAsync(ms);

describe("`shadowRegistry`", () => {
  let registry: ShadowRegistry;
  let ignore: typeof addOwnHost;
  const onChange = vi.fn();

  const { observers, watched, resize } = mockResizeObserver();

  beforeAll(async () => {
    stubIdleCallback();
    vi.stubGlobal("chrome", { dom: { openOrClosedShadowRoot } });

    /** The closed root API is resolved on load */
    vi.resetModules();
    registry = (await import("./registry")).shadowRegistry;
    ignore = (await import("./hosts")).addOwnHost;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    document.body.innerHTML = "";
    onChange.mockClear();
  });

  afterEach(() => {
    registry.stop();
    vi.useRealTimers();
  });
  afterAll(() => vi.unstubAllGlobals());

  describe("on start", () => {
    test("should find custom element roots synchronously", () => {
      const root = attach(append("x-login"), LOGIN);
      const clock = vi.spyOn(performance, "now").mockReturnValue(0); /** Never run out of time */
      registry.start(onChange);
      clock.mockRestore();
      expect(registry.fieldRoots.has(root)).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    test("should stop the first scan when out of time, and find the root later", async () => {
      const root = attach(append("x-login"), LOGIN);
      let now = 0;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 5)); /** More than the 4ms of a slice */
      registry.start(onChange);
      clock.mockRestore();
      expect(registry.roots.size).toBe(0);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should notify about fields found synchronously", async () => {
      attach(append("x-login"), LOGIN);
      registry.start(onChange);
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    });

    test.each(["open", "closed"] as const)("should find %s roots on built-in elements", async (mode) => {
      const host = append("div");
      host.innerHTML = "<p>fallback</p>";
      const root = attach(host, LOGIN, mode);
      registry.start(onChange);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should find deeply nested roots", async () => {
      let parent: ParentNode = document.body;
      for (let i = 0; i < 50; i++) parent = attach(append(i % 2 ? "div" : "x-nested", parent), "");
      (parent as ShadowRoot).innerHTML = LOGIN;

      registry.start(onChange);
      await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(1));
      expect(registry.roots.size).toBe(50);
    });

    test("should tell roots with input candidates apart", async () => {
      attach(append("x-icon"), "<i></i>");
      attach(append("x-token"), '<input type="hidden" /><input type="checkbox" /><button>ok</button>');
      registry.start(onChange);
      await vi.waitFor(() => expect(registry.roots.size).toBe(2));
      expect(registry.fieldRoots.size).toBe(0);
    });

    test("should ignore our own elements, but not the ones of a page with the same name", async () => {
      const own = append("protonpass-control-abc");
      ignore(own);
      attach(own, LOGIN);
      const root = attach(append("protonpass-control-abc"), LOGIN);
      registry.start(onChange);
      await settle();
      expect(Array.from(registry.roots)).toEqual([root]);
    });
  });

  describe("on page changes", () => {
    beforeEach(async () => {
      registry.start(onChange);
      await settle();
      onChange.mockClear();
    });

    test("should not notify when there is nothing to detect", async () => {
      append("div").innerHTML = "<p>hello</p>";
      attach(append("x-icon"), "<i></i>");
      await settle();
      expect(registry.roots.size).toBe(1);
      expect(onChange).not.toHaveBeenCalled();
    });

    test("should find added hosts, even without light children", async () => {
      const root = attach(append("div"), LOGIN);
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(registry.fieldRoots.has(root)).toBe(true);
    });

    test("should find hosts nested in an added subtree", async () => {
      const wrapper = document.createElement("section");
      const root = attach(append("div", append("p", wrapper)), LOGIN);
      document.body.append(wrapper);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should find hosts added to an already scanned element", async () => {
      const wrapper = append("section");
      append("p", wrapper);
      await settle();
      const root = attach(append("div", wrapper), LOGIN);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should report each new root to subscribers, with or without fields", async () => {
      const onRootAdded = vi.fn();
      const unsubscribe = registry.subscribe(onRootAdded);
      const root = attach(append("x-tooltip"), "<p></p>");
      await vi.waitFor(() => expect(onRootAdded.mock.calls).toEqual([[root]]));

      unsubscribe();
      const other = attach(append("x-tooltip"), "<p></p>");
      await vi.waitFor(() => expect(registry.roots.has(other)).toBe(true));
      expect(onRootAdded).toHaveBeenCalledTimes(1);
    });

    test("should detect fields added to & removed from a known root", async () => {
      const root = attach(append("x-steps"), "<p>step 1</p>");
      await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));
      await settle();
      const { version } = registry;

      root.innerHTML = LOGIN;
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
      expect(registry.version).toBeGreaterThan(version);
      onChange.mockClear();

      root.innerHTML = "<p>done</p>";
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(false));
      expect(onChange).toHaveBeenCalled();
    });

    test("should detect hidden inputs turned into candidates", async () => {
      const root = attach(append("x-field"), '<input type="hidden" />');
      await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));
      root.querySelector("input")!.setAttribute("type", "text");
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should forget removed hosts and find them again", async () => {
      const host = append("x-login");
      const root = attach(host, LOGIN);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));

      onChange.mockClear();
      host.remove();
      await vi.waitFor(() => expect(registry.roots.size).toBe(0));
      expect(registry.fieldRoots.size).toBe(0);
      expect(onChange).toHaveBeenCalledTimes(1);

      document.body.append(host);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should ignore roots which were removed before their turn", async () => {
      const onRootAdded = vi.fn();
      const unsubscribe = registry.subscribe(onRootAdded);
      const wrapper = append("section");
      attach(append("div", wrapper), LOGIN);
      /** Out of time once `wrapper` is visited: its content has to wait */
      const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(100);
      await settle(16);
      clock.mockRestore();
      wrapper.remove();
      await settle(1_000);
      unsubscribe();
      expect(onRootAdded).not.toHaveBeenCalled();
      expect(registry.roots.size).toBe(0);
      expect(onChange).not.toHaveBeenCalled();
    });

    /** `<input name="localName">` does this in browsers, not in happy-dom */
    test("should support forms which override `localName`", async () => {
      const form = document.createElement("form");
      Object.defineProperty(form, "localName", { value: document.createElement("input") });
      document.body.append(form);
      const root = attach(append("x-login"), LOGIN);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should stop listening to removed roots", async () => {
      const host = append("x-app");
      const root = attach(host, "<div><p>loading</p></div>");
      await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));
      host.remove();
      await vi.waitFor(() => expect(registry.roots.size).toBe(0));

      attach(root.querySelector("div")!, LOGIN);
      root.querySelector("div")!.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }));
      expect(registry.roots.size).toBe(0);
    });

    /** The host index depends on the tree of each host */
    test.each([
      ["into a root", (main: Element) => main],
      ["out of a root", () => document.body],
    ])("should change version when a host moves %s", async (_, getTarget) => {
      const main = attach(append("x-app"), "<main></main>").querySelector("main")!;
      const target = getTarget(main);
      const host = append("x-field", target === main ? document.body : main);
      const root = attach(host, LOGIN);
      await vi.waitFor(() => expect(registry.roots.size).toBe(2));
      await settle();
      const { version } = registry;

      target.append(host);
      await vi.waitFor(() => expect(registry.version).toBeGreaterThan(version));
      expect(registry.fieldRoots.has(root)).toBe(true);
    });

    /** Closed roots cannot be read before Safari 26 */
    test("should not watch our own elements when their root cannot be read", async () => {
      const [own, late] = [document.createElement("protonpass-control-abc"), document.createElement("x-late")];
      ignore(own);
      document.body.append(own, late);
      await vi.waitFor(() => expect(watched()).toContain(late));
      expect(watched()).not.toContain(own);
    });

    test("should change version and stop watching once hosts are removed", async () => {
      const watchedHost = append("x-late");
      const host = append("x-app");
      attach(host, "<i></i>");
      await vi.waitFor(() => expect(registry.roots.size).toBe(1));
      await vi.waitFor(() => expect(watched()).toContain(watchedHost));
      await settle();
      const { version } = registry;

      host.remove();
      watchedHost.remove();
      await vi.waitFor(() => expect(registry.version).toBeGreaterThan(version));
      expect(watched()).not.toContain(watchedHost);
    });

    test("should keep the order of roots when one of them changes", async () => {
      const roots = [append("x-login"), append("x-cell")].map((host) => attach(host, LOGIN));
      await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(2));
      onChange.mockClear();

      roots[0].append(document.createElement("i"));
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(Array.from(registry.fieldRoots)).toEqual(roots);
    });

    test("should not read closed roots synchronously on pages without custom elements", async () => {
      ["div", "header", "nav", "main", "footer"].forEach((tag) => append(tag));
      openOrClosedShadowRoot.mockClear();
      registry.start(onChange);
      expect(openOrClosedShadowRoot).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(openOrClosedShadowRoot).toHaveBeenCalled());
    });

    test("should not read the closed root of an element which cannot have one", async () => {
      const label = append("label");
      await settle();
      openOrClosedShadowRoot.mockClear();
      label.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }));
      expect(openOrClosedShadowRoot).not.toHaveBeenCalled();
    });

    /** Consumers would go through every root again otherwise */
    test("should keep the same version when roots do not change", async () => {
      const host = append("x-icon");
      const root = attach(host, "<i></i>");
      await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));
      await settle();
      const { version } = registry;

      append("p").remove();
      host.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }));
      await settle(700); /** Removed hosts are looked for after 500ms */
      expect(registry.version).toBe(version);
    });

    test("should catch up after too many mutations in a root", async () => {
      const main = attach(append("x-app"), "<main></main>").querySelector("main")!;
      await vi.waitFor(() => expect(registry.roots.size).toBe(1));

      for (let i = 0; i < 5_000; i++) append("b", main);
      const root = attach(append("div", main), LOGIN);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true), { timeout: 5_000 });
    });

    test("should catch up after too many mutations in the page", async () => {
      const known = attach(append("x-app"), "<main></main>");
      await vi.waitFor(() => expect(registry.roots.has(known)).toBe(true));

      for (let i = 0; i < 5_000; i++) append("b");
      const light = attach(append("div"), LOGIN);
      const nested = attach(append("div", known.querySelector("main")!), LOGIN);

      await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(2), { timeout: 5_000 });
      expect(registry.fieldRoots.has(light)).toBe(true);
      expect(registry.fieldRoots.has(nested)).toBe(true);
    });
  });

  describe("late `attachShadow`", () => {
    test("should find the root of an element under a root when its host is resized", async () => {
      const app = append("x-app");
      const host = append("x-late", attach(app, ""));
      registry.start(onChange);
      await settle();

      const root = attach(host, LOGIN);
      resize(app);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });

    test("should find all roots of a tag when one element gets its root", async () => {
      const hosts = Array.from({ length: 20 }, () => append("x-late", append("section")));
      registry.start(onChange);
      await settle();
      expect(watched().filter((el) => el.localName === "x-late").length).toBeLessThan(hosts.length);

      hosts.forEach((host) => attach(host, LOGIN));
      resize(hosts[0]);
      await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(hosts.length));
    });

    test("should not watch built-in elements", async () => {
      append("div");
      registry.start(onChange);
      await settle();
      expect(watched()).toEqual([]);
    });

    test("should find nested roots on focus", async () => {
      const host = append("div");
      host.innerHTML = "<p>loading</p>";
      registry.start(onChange);
      await settle();

      const outer = attach(host, "<div>loading</div>");
      const inner = attach(outer.querySelector("div")!, LOGIN);
      /** Browsers re-target to the outermost host, happy-dom does not */
      host.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }));
      await vi.waitFor(() => expect(registry.fieldRoots.has(inner)).toBe(true));
    });

    test("should find roots on focus inside a known root", async () => {
      const app = attach(append("x-app"), "<main><div>loading</div></main>");
      registry.start(onChange);
      await settle();

      const host = app.querySelector("div")!;
      const root = attach(host, LOGIN);
      /** Not composed: same as an event whose `relatedTarget` is in that root */
      host.dispatchEvent(new Event("focusin", { bubbles: true }));
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });
  });

  describe("on stop", () => {
    test("should release everything", async () => {
      append("div");
      const known = attach(append("x-app"), LOGIN);
      registry.start(onChange);
      await settle();

      registry.stop();
      onChange.mockClear();
      expect(registry.roots.size).toBe(0);
      expect(registry.fieldRoots.size).toBe(0);
      expect(observers.size).toBe(0);

      attach(append("div"), LOGIN);
      known.innerHTML = LOGIN;
      known.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }));
      await settle();
      expect(registry.roots.size).toBe(0);
      expect(onChange).not.toHaveBeenCalled();
    });

    test("should do nothing more when stopped by a listener", async () => {
      for (let i = 0; i < 2_000; i++) append("div").append("text");
      attach(append("x-app"), LOGIN);

      const onStop = vi.fn(() => registry.stop());
      registry.start(onStop);
      await vi.waitFor(() => expect(onStop).toHaveBeenCalled());

      const idle = vi.spyOn(globalThis, "requestIdleCallback");
      await settle(300);
      expect(idle).not.toHaveBeenCalled();
      idle.mockRestore();
    });

    test("should find everything again on restart", async () => {
      const host = append("div");
      host.innerHTML = "<p>fallback</p>";
      const root = attach(host, LOGIN, "open");
      registry.start(onChange);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));

      registry.stop();
      registry.start(onChange);
      await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
    });
  });
});
