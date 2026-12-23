import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot } from "../../tests/dom";
import { isMountPoint, isValidShadowHostName, kCustomElementSelector, kHostCandidateSelector } from "./hosts";

const create = (html: string) => {
  const template = document.createElement("div");
  template.innerHTML = html;
  return template.firstElementChild as HTMLElement;
};

describe("Shadow hosts", () => {
  test("should only leave out elements which cannot host a root", () => {
    const tags = ["div", "p", "x-login", "input", "form", "a", "svg"];
    const matches = (selector: string) => tags.filter((tag) => document.createElement(tag).matches(selector));
    expect(tags.filter(isValidShadowHostName)).toEqual(["div", "p", "x-login"]);
    expect(matches(kHostCandidateSelector)).toEqual(["div", "p", "x-login"]);
    expect(matches(kCustomElementSelector)).toEqual(["x-login"]);
  });

  /** `:empty` also matches elements with text in happy-dom: not covered */
  test.each([
    ["<div></div>", true],
    ["<div><!-- app --></div>", true],
    ["<div><p></p></div>", false],
  ])("`isMountPoint` %s: %s", (html, expected) => expect(isMountPoint(create(html))).toBe(expected));

  describe("`getShadowRoot`", () => {
    const openOrClosedShadowRoot = vi.fn();

    /** The API is resolved on load */
    const load = async () => {
      vi.resetModules();
      return (await import("./hosts")).getShadowRoot;
    };

    beforeEach(() => {
      openOrClosedShadowRoot.mockReset();
      vi.stubGlobal("chrome", { dom: { openOrClosedShadowRoot } });
    });

    afterEach(() => vi.unstubAllGlobals());

    test("should not use the slower API for open roots", async () => {
      const getShadowRoot = await load();
      const host = document.createElement("div");
      expect(getShadowRoot(host)).toBeFalsy();
      const root = attachShadowRoot(host, "");
      openOrClosedShadowRoot.mockClear();
      expect(getShadowRoot(host)).toBe(root);
      expect(openOrClosedShadowRoot).not.toHaveBeenCalled();
    });

    test("should ignore elements the API throws on", async () => {
      const getShadowRoot = await load();
      openOrClosedShadowRoot.mockImplementation(() => {
        throw new TypeError();
      });
      expect(getShadowRoot(document.createElement("div"))).toBe(null);
    });

    test("should be limited to open roots without the API", async () => {
      vi.stubGlobal("chrome", {});
      const getShadowRoot = await load();
      const host = document.createElement("div");
      attachShadowRoot(host, "", "closed");
      expect(getShadowRoot(host)).toBe(null);
    });
  });
});
