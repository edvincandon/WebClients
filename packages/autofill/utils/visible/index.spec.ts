import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, mockLayout, query, startRegistry, stubIdleCallback } from "../../tests/dom";
import { flagOverride } from "../overrides";
import { shadowRegistry } from "../shadow/registry";
import { clearVisibilityCache, isVisibleForm } from "./index";

describe("`isVisibleForm`", () => {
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
