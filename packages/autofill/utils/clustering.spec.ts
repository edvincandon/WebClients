import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { attachShadowRoot, ids, mockLayout, query, startRegistry, stubIdleCallback } from "../tests/dom";
import { resolveFormClusters } from "./clustering";
import { flagOverride } from "./overrides";
import { shadowRegistry } from "./shadow/registry";
import { clearVisibilityCache } from "./visible";

describe("`resolveFormClusters`", () => {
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

  test("should cluster fields sitting in different roots", () => {
    document.body.innerHTML = '<main><div id="form"><x-email></x-email><x-password></x-password></div></main>';
    attachShadowRoot(query("x-email"), '<input type="email" />');
    attachShadowRoot(query("x-password"), '<input type="password" />');
    startRegistry();
    expect(ids(resolveFormClusters(document))).toEqual(["form"]);
  });

  test("should not cluster fields of a form wrapping their root", () => {
    document.body.innerHTML = "<form><x-email></x-email><x-password></x-password></form>";
    attachShadowRoot(query("x-email"), '<input type="email" />');
    attachShadowRoot(query("x-password"), '<input type="password" />');
    startRegistry();
    expect(resolveFormClusters(document)).toEqual([]);
  });

  test("should keep fields directly under unrelated roots apart", () => {
    document.body.innerHTML = '<main id="login"><x-login></x-login></main><aside id="newsletter"><x-newsletter></x-newsletter></aside>';
    attachShadowRoot(query("x-login"), '<input type="email" /><input type="password" />');
    attachShadowRoot(query("x-newsletter"), '<input type="email" /><input type="text" />');
    startRegistry();
    expect(resolveFormClusters(document).map(({ localName }) => localName)).toEqual(["x-login", "x-newsletter"]);
  });

  /** The positioned box is in the root of the dialog, which its fields are not part of */
  test("should keep a slotted dialog apart from the page behind it", () => {
    document.body.innerHTML = `
      <div id="newsletter"><p><input type="email" /></p><p><input type="text" /></p></div>
      <x-dialog><div id="login"><p><input type="email" /></p><p><input type="password" /></p></div></x-dialog>`;
    const root = attachShadowRoot(query("x-dialog"), '<div style="position: fixed"><slot></slot></div>');
    /** Not supported by happy-dom */
    Object.defineProperty(query("#login"), "assignedSlot", { value: root.querySelector("slot") });
    startRegistry();
    expect(ids(resolveFormClusters(document))).toEqual(["newsletter", "login"]);
  });

  test("should not cluster fields of website rules in a root", () => {
    document.body.innerHTML = "<x-login></x-login>";
    const form = query("div", attachShadowRoot(query("x-login"), '<div><input type="email" /><input type="password" /></div>'));
    startRegistry();
    flagOverride({ form, fields: [], formType: "login" });
    expect(resolveFormClusters(document)).toEqual([]);
  });

  describe("next to fields in shadow roots", () => {
    const EMAIL = '<input type="email" />';
    const PASSWORD = '<input type="password" />';
    const SUBMIT = '<button type="submit">Continue</button>';
    const LOGIN = `<div id="login">${EMAIL}${PASSWORD}${SUBMIT}</div>`;
    const NEWS = `<div id="news">${EMAIL}${SUBMIT}</div>`;
    const ROOTS = { "x-search": '<div><input type="text" /></div>', "x-email": EMAIL, "x-password": PASSWORD, "x-button": SUBMIT };

    test.each([
      ["a login", `<x-search></x-search>${LOGIN}`, ["login"]],
      ["a login with its button in a root", `<div id="login">${EMAIL}${PASSWORD}<x-button></x-button></div>`, ["login"]],
      ["a login with its email in a root", `<div id="login"><x-email></x-email><div id="inner">${PASSWORD}${SUBMIT}</div></div>`, ["login"]],
      ["a login with its password in a root", `<div id="login"><x-password></x-password><div id="inner">${EMAIL}${SUBMIT}</div></div>`, ["login"]],
      ["a sign-up with its email in a root", `<div id="login"><x-email></x-email><div id="inner">${PASSWORD}${PASSWORD}${SUBMIT}</div></div>`, ["login"]],
      ["a login made of roots & another form", `<x-email></x-email><x-password></x-password><x-button></x-button>${NEWS}`, ["app"]],
      ["fields without a parent of their own", `${EMAIL}${PASSWORD}<x-button></x-button>${NEWS}`, ["app"]],
    ])("should resolve %s", (_, html, expected) => {
      document.body.innerHTML = `<div id="app">${html}</div>`;
      Object.entries(ROOTS).forEach(([tag, content]) => document.querySelectorAll(tag).forEach((host) => attachShadowRoot(host, content)));
      startRegistry();
      expect(ids(resolveFormClusters(document)).filter(Boolean).sort()).toEqual(expected);
    });
  });

  test("should keep a slotted login apart from a field of the component around it", () => {
    document.body.innerHTML = '<x-shell id="shell"><div id="login"><input type="email" /><input type="password" /><button type="submit">Log in</button></div></x-shell>';
    attachShadowRoot(query("x-shell"), '<header id="header"><p><input type="text" /></p></header><slot></slot>');
    startRegistry();
    const clusters = ids(resolveFormClusters(document));
    expect(clusters).toContain("login");
    expect(clusters).not.toContain("shell");
  });

  test("should keep a slotted login apart from a field directly in the root around it", () => {
    document.body.innerHTML = '<x-shell id="shell"><div id="login"><input type="email" /><input type="password" /><button type="submit">Log in</button></div></x-shell>';
    attachShadowRoot(query("x-shell"), '<input type="text" /><slot></slot>');
    startRegistry();
    expect(ids(resolveFormClusters(document))).toEqual(["login"]);
  });

  test("should not lose fields when all they share is the page", () => {
    document.body.innerHTML = '<div id="light"><p><input type="email" /></p><p><input type="password" /></p></div><x-search></x-search>';
    attachShadowRoot(query("x-search"), '<div><input type="text" /></div>');
    startRegistry();
    expect(ids(resolveFormClusters(document))).toContain("light");
  });

  test.each([
    ["fields", '<input type="text" />'],
    ["buttons", '<button type="submit">Add to cart</button>'],
  ])("should still cluster the page when roots have too many %s", (_, html) => {
    document.body.innerHTML = '<main><div id="light"><input type="email" /><input type="password" /></div></main><x-table></x-table>';
    attachShadowRoot(query("x-table"), html.repeat(60));
    startRegistry();
    expect(ids(resolveFormClusters(document))).toEqual(["light"]);
  });
});
