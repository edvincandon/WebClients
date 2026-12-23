import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, mockLayout, query, startRegistry, stubIdleCallback } from "../tests/dom";
import { excludeClusterableNodes, excludeForms } from "./exclusion";
import { isIgnored } from "./flags";
import { shadowRegistry } from "./shadow/registry";

describe("Exclusions in shadow roots", () => {
  beforeAll(stubIdleCallback);
  beforeEach(mockLayout);

  afterEach(() => {
    shadowRegistry.stop();
    vi.restoreAllMocks();
  });

  test("should not exclude a layout table because of the one it wraps in a root", () => {
    const row = `<tr>${"<td></td>".repeat(4)}</tr>`;
    document.body.innerHTML = `<table>${row}<tr><td><x-login></x-login></td></tr></table>`;
    attachShadowRoot(query("x-login"), "<table><tr><td><input /></td></tr></table>");
    startRegistry();
    excludeClusterableNodes(document);
    expect(isIgnored(query("table"))).toBe(false);
  });

  test("should ignore forms in the roots of a data table", () => {
    document.body.innerHTML = `<table><tr>${"<td><x-row></x-row></td>".repeat(3)}</tr></table>`;
    const roots = Array.from(document.querySelectorAll("x-row"), (host) => attachShadowRoot(host, "<form><input /></form>"));
    startRegistry();
    excludeForms(document);
    expect(roots.every((root) => isIgnored(query("form", root)))).toBe(true);
  });
});
