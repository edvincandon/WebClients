import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, mockLayout, query, startRegistry, stubIdleCallback } from "../../tests/dom";
import { flagOverride } from "../overrides";
import { shadowRegistry } from "../shadow/registry";
import { clearVisibilityCache, isVisible, isVisibleForm } from "./index";

beforeAll(stubIdleCallback);

beforeEach(() => {
  document.body.innerHTML = "";
  clearVisibilityCache();
  mockLayout();
});

afterEach(() => {
  shadowRegistry.stop();
  vi.restoreAllMocks();
});

describe("`isVisible`", () => {
  /** The test environment does not expand the `overflow` shorthand */
  const isSlottedInputVisible = (style: string, options = { opacity: true, slots: true }) => {
    document.body.innerHTML = "<x-card><input /></x-card>";
    const root = attachShadowRoot(query("x-card"), `<div style="${style}"><slot></slot></div>`);
    const rect = { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 0, width: 200, height: 0 } as DOMRect;
    if (style.includes("height: 0")) query("div", root).getBoundingClientRect = () => rect;
    return isVisible(query("input"), options);
  };

  test.each(["height: 0; overflow-x: hidden; overflow-y: hidden", "clip-path: inset(100%)", "opacity: 0"])("should not consider an input which its component hides: %s", (style) => {
    expect(isSlottedInputVisible(style)).toBe(false);
  });

  test.each(["", "overflow-x: hidden; overflow-y: hidden", "position: relative"])("should consider an input which its component shows: %s", (style) => {
    expect(isSlottedInputVisible(style)).toBe(true);
  });

  /** Nothing detects a form again when its component reveals it */
  test("should not check the component for detection", () => {
    expect(isSlottedInputVisible("clip-path: inset(100%)", { opacity: true, slots: false })).toBe(true);
  });

  test("should check the position of the input rather than the one of a fixed component", () => {
    const isOffscreenVisible = (left: number) => {
      const rect = { x: left, y: 10, top: 10, left, right: left + 200, bottom: 60, width: 200, height: 50 } as DOMRect;
      document.body.innerHTML = "<x-card><input /></x-card>";
      attachShadowRoot(query("x-card"), '<div style="position: fixed"><slot style="display: contents"></slot></div>');
      query("input").getBoundingClientRect = () => rect;
      return isVisible(query("input"), { opacity: false, slots: true });
    };

    expect(isOffscreenVisible(10)).toBe(true);
    expect(isOffscreenVisible(-500)).toBe(false);
  });

  test("should check what is around the component as well", () => {
    document.body.innerHTML = '<div style="clip-path: inset(100%)"><x-card><input /></x-card></div>';
    attachShadowRoot(query("x-card"), '<div style="position: fixed"><slot></slot></div>');
    expect(isVisible(query("input"), { opacity: false, slots: true })).toBe(false);
  });

  /** The host is empty, as its content is `fixed`: it does not clip what is slotted */
  test("should consider an input in a fixed box, whatever the size of its component", () => {
    document.body.innerHTML = '<x-modal style="overflow-x: hidden; overflow-y: hidden"><input /></x-modal>';
    query("x-modal").getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
    attachShadowRoot(query("x-modal"), '<div style="position: fixed"><slot></slot></div>');
    expect(isVisible(query("input"), { opacity: false, slots: true })).toBe(true);
  });

  test("should not consider an input in a fixed box which the component hides", () => {
    document.body.innerHTML = "<x-card><input /></x-card>";
    attachShadowRoot(query("x-card"), '<div style="clip-path: inset(100%)"><div style="position: fixed"><slot></slot></div></div>');
    expect(isVisible(query("input"), { opacity: false, slots: true })).toBe(false);
  });

  test("should ignore the opacity of the component when asked to", () => {
    expect(isSlottedInputVisible("opacity: 0", { opacity: false, slots: true })).toBe(true);
  });
});

describe("`isVisibleForm`", () => {
  test("should look for inputs in nested roots", () => {
    document.body.innerHTML = "<form><x-field></x-field></form>";
    attachShadowRoot(query("x-input", attachShadowRoot(query("x-field"), "<x-input></x-input>")), '<input type="email" />');
    startRegistry();
    expect(isVisibleForm(query("form"))).toBe(true);
  });

  test("should not consider a form without inputs, unless set by a website rule", () => {
    document.body.innerHTML = "<x-form></x-form>";
    const form = query("form", attachShadowRoot(query("x-form"), "<form><x-custom-input></x-custom-input></form>"));
    startRegistry();
    expect(isVisibleForm(form)).toBe(false);

    flagOverride({ form, formType: "login", fields: [] });
    expect(isVisibleForm(form)).toBe(true);

    /** Components may hide the actual input */
    const input = form.appendChild(document.createElement("input"));
    input.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }) as DOMRect;
    expect(isVisibleForm(form, { skipCache: true })).toBe(true);
  });
});
