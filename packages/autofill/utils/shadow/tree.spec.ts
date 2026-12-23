import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, ids, query, startRegistry as start, stubIdleCallback } from "../../tests/dom";
import { getLabelFor } from "../dom";
import { addOwnHost } from "./hosts";
import { shadowRegistry } from "./registry";
import {
  compareTreeOrder,
  composedClosest,
  composedCount,
  composedParent,
  composedQuery,
  composedQueryAll,
  flatTreeParent,
  flatTreeText,
  shadowPiercingContains,
} from "./tree";

describe("Shadow tree helpers", () => {
  beforeAll(stubIdleCallback);
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => shadowRegistry.stop());
  afterAll(() => vi.unstubAllGlobals());

  describe("`composedQueryAll`", () => {
    test("should use the native method without any root", () => {
      document.body.innerHTML = '<input id="a" /><p><input id="b" /></p>';
      start();
      expect(ids(composedQueryAll(document, "input"))).toEqual(["a", "b"]);
      expect(composedCount(document, "input")).toBe(2);
    });

    test("should return elements in tree order, nested roots included", () => {
      document.body.innerHTML = '<input id="a" /><x-one></x-one><input id="d" /><x-two></x-two><input id="f" />';
      const one = attachShadowRoot(query("x-one"), '<input id="b" /><x-deep></x-deep>');
      attachShadowRoot(query("x-deep", one), '<input id="c" />');
      attachShadowRoot(query("x-two"), '<input id="e" />');
      start();

      expect(ids(composedQueryAll(document, "input"))).toEqual(["a", "b", "c", "d", "e", "f"]);
      expect(composedCount(document, "input")).toBe(6);
      expect(ids(composedQueryAll(one, "input"))).toEqual(["b", "c"]);
    });

    test("should return a host once when it matches, before its content", () => {
      document.body.innerHTML = '<x-field id="host"></x-field>';
      attachShadowRoot(query("x-field"), '<input id="input" />');
      start();
      expect(ids(composedQueryAll(document, "x-field, input"))).toEqual(["host", "input"]);
      expect(composedCount(document, "x-field, input")).toBe(2);
      expect(composedCount(query("x-field"), "input")).toBe(1);
    });

    test("should look into the root of the scope, then its children", () => {
      document.body.innerHTML = '<x-form><input id="slotted" /></x-form><input id="outside" />';
      attachShadowRoot(query("x-form"), '<input id="own" /><slot></slot>');
      start();
      expect(ids(composedQueryAll(query("x-form"), "input"))).toEqual(["own", "slotted"]);
    });

    test("should support any id, class or number of hosts", async () => {
      document.body.innerHTML = Array.from({ length: 40 }, (_, i) => `<div id="1:${i}" class="a/b [c]"></div>`).join("");
      document.querySelectorAll("div").forEach((host, i) => attachShadowRoot(host, `<input id="${i}" />`));
      start();
      await vi.waitFor(() => expect(shadowRegistry.fieldRoots.size).toBe(40));
      expect(ids(composedQueryAll(document, "input"))).toEqual(Array.from({ length: 40 }, (_, i) => `${i}`));
    });

    test("should update after page changes", async () => {
      document.body.innerHTML = "<x-one></x-one><x-two></x-two>";
      attachShadowRoot(query("x-one"), '<input id="a" />');
      attachShadowRoot(query("x-two"), '<input id="b" />');
      start();
      expect(ids(composedQueryAll(document, "input"))).toEqual(["a", "b"]);

      document.body.append(query("x-one"));
      await Promise.resolve();
      expect(ids(composedQueryAll(document, "input"))).toEqual(["b", "a"]);
    });

    test("should search roots which only hold a label", () => {
      document.body.innerHTML = "<x-label></x-label>";
      attachShadowRoot(query("x-label"), '<span class="label" id="label">Email</span>');
      start();
      expect(ids(composedQueryAll(document, "span"))).toEqual(["label"]);
    });

    test("should find a submit button in a root next to fields in the page", () => {
      document.body.innerHTML = "<form><input /><x-button></x-button></form>";
      attachShadowRoot(query("x-button"), '<button id="submit">Login</button>');
      start();
      expect(composedQuery(query("form"), "button")?.id).toBe("submit");
    });
  });

  describe("`composedQuery`", () => {
    test("should return the first match in tree order among several roots", () => {
      document.body.innerHTML = "<x-one></x-one><x-two></x-two>";
      attachShadowRoot(query("x-two"), '<input /><label id="two"></label>'); /** Has a field: indexed first */
      attachShadowRoot(query("x-one"), '<x-deep></x-deep>');
      attachShadowRoot(query("x-deep", query("x-one").shadowRoot!), '<label id="one"></label>');
      start();
      expect(composedQuery(document, "label")?.id).toBe("one");
      expect(composedQuery(document, "table")).toBe(null);
    });

    test("should search each tree once when nothing matches", () => {
      document.body.innerHTML = "<x-one></x-one><p></p>";
      const root = attachShadowRoot(query("x-one"), "<input />");
      start();
      composedQuery(document, "label"); /** Builds the index */
      const trees = [document, root].map((tree) => [vi.spyOn(tree, "querySelector"), vi.spyOn(tree, "querySelectorAll")]);
      expect(composedQuery(document, "table")).toBe(null);
      trees.forEach(([first, all]) => {
        expect(first).toHaveBeenCalledTimes(1);
        expect(all).not.toHaveBeenCalled();
      });
      trees.flat().forEach((spy) => spy.mockRestore());
    });
  });

  describe("Relations", () => {
    test("should cross shadow roots", () => {
      document.body.innerHTML = "<form><x-field></x-field></form>";
      const root = attachShadowRoot(query("x-field"), "<p><input /></p>");
      const input = query("input", root);

      expect(composedParent(input)).toBe(query("p", root));
      expect(composedParent(query("p", root))).toBe(query("x-field"));
      expect(composedParent(document.documentElement)).toBe(null);
      expect(composedClosest(input, "form")).toBe(query("form"));
      expect(shadowPiercingContains(query("form"), input)).toBe(true);
      expect(shadowPiercingContains(query("p", root), query("form"))).toBe(false);
    });

    test("should return the flat tree parent of slotted elements", () => {
      document.body.innerHTML = "<x-dialog><input /></x-dialog>";
      const root = attachShadowRoot(query("x-dialog"), "<div><slot></slot></div>");
      /** Not implemented in happy-dom */
      Object.defineProperty(query("input"), "assignedSlot", { value: query("slot", root) });
      expect(flatTreeParent(query("input"))).toBe(query("slot", root));
      expect(composedParent(query("input"))).toBe(query("x-dialog"));
    });
  });

  describe("`compareTreeOrder`", () => {
    test("should sort elements of different roots in tree order", () => {
      document.body.innerHTML = '<x-one></x-one><input id="c" /><x-two></x-two>';
      const one = attachShadowRoot(query("x-one"), '<input id="a" /><x-deep></x-deep>');
      const deep = attachShadowRoot(query("x-deep", one), '<input id="b" />');
      const two = attachShadowRoot(query("x-two"), '<input id="d" /><input id="e" />');

      const fields = [query("#e", two), query("#c"), query("#b", deep), query("#d", two), query("#a", one)];
      expect(ids(fields.sort(compareTreeOrder))).toEqual(["a", "b", "c", "d", "e"]);
    });

    test("should sort a host before its content", () => {
      document.body.innerHTML = "<x-one></x-one>";
      const input = query("input", attachShadowRoot(query("x-one"), "<input />"));
      expect(compareTreeOrder(query("x-one"), input)).toBe(-1);
      expect(compareTreeOrder(input, query("x-one"))).toBe(1);
      expect(compareTreeOrder(input, input)).toBe(0);
    });
  });

  describe("Text", () => {
    test("should read the text of nested roots & slots", () => {
      document.body.innerHTML = "<x-label></x-label><x-button>Sign up</x-button>";
      const label = attachShadowRoot(query("x-label"), "<style>p {}</style><p>Your</p><x-text></x-text>");
      attachShadowRoot(query("x-text", label), "email");
      const button = attachShadowRoot(query("x-button"), "<button><slot></slot></button>");
      start();

      expect(flatTreeText(query("x-label"))).toBe("Your email");
      expect(flatTreeText(query("button", button))).toBe("Sign up");
    });

    /** The `*` of required fields is in the root, the label is slotted */
    test("should read slots sitting next to some text", () => {
      document.body.innerHTML = '<x-field><span slot="label">Email or username</span></x-field>';
      const root = attachShadowRoot(query("x-field"), '<label><slot name="label"></slot><span>*</span></label><input />');
      start();

      expect(flatTreeText(getLabelFor(query("input", root))!)).toBe("Email or username *");
    });

    test("should read components sitting next to some text", () => {
      document.body.innerHTML = "<label>* <x-label></x-label></label>";
      attachShadowRoot(query("x-label"), "<span>Password</span>");
      start();
      expect(flatTreeText(query("label"))).toBe("* Password");
    });

    test("should only read `innerText` when no component is involved", () => {
      document.body.innerHTML = "<x-chat></x-chat><button><i></i></button><div><b>Email</b>\n  address</div>";
      attachShadowRoot(query("x-chat"), "<p>Help</p>");
      start();
      const getStyle = vi.spyOn(globalThis, "getComputedStyle");
      ["button", "div"].forEach((tag) => expect(flatTreeText(query(tag))).toBe(query(tag).innerText));
      expect(getStyle).not.toHaveBeenCalled();
      getStyle.mockRestore();
    });

    test("should leave out what is not text on screen", () => {
      document.body.innerHTML = '<button><svg><title>Show password</title></svg><i style="visibility: hidden">hidden</i></button><x-field></x-field>';
      const root = attachShadowRoot(query("x-field"), "<style>.new-password {}</style><input />");
      start();

      /** happy-dom does not leave out hidden elements */
      Object.defineProperty(query("button"), "innerText", { value: "" });
      expect(flatTreeText(query("button"))).toBe("");
      expect(flatTreeText(query("style", root))).toBe("");
    });

    test("should leave out our own elements", () => {
      document.body.innerHTML = "<x-field><span>Email</span></x-field>";
      const root = attachShadowRoot(query("x-field"), "<label><slot></slot><x-icon></x-icon></label>");
      attachShadowRoot(query("x-icon", root), "<b>1</b>");
      start();
      expect(flatTreeText(query("label", root))).toBe("Email 1");

      addOwnHost(query("x-icon", root));
      expect(flatTreeText(query("label", root))).toBe("Email");
    });

    test("should keep the full text of large elements", () => {
      document.body.innerHTML = "<x-page></x-page>";
      const root = attachShadowRoot(query("x-page"), `<main>${"<p>text</p>".repeat(200)}<slot></slot>last</main>`);
      start();

      expect(flatTreeText(query("main", root))).toContain("last");
    });
  });
});
