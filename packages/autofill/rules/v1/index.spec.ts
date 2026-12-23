import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { clearDetectionCache, createRulesetRegistry, getTypeScore, prepass } from "../../index";
import { randomForestModelProvider } from "../../models/random_forest";
import { attachShadowRoot, mockLayout, startRegistry, stubIdleCallback } from "../../tests/dom";
import { fieldTypes, formTypes } from "../../types";
import { shadowRegistry } from "../../utils/shadow/registry";

const ruleset = createRulesetRegistry({ randomForest: randomForestModelProvider }).make("randomForest");

/** Scores of the bundled model, for every form & field of the page */
const detect = () => {
  clearDetectionCache();
  prepass(document);
  const bound = ruleset.against(document);
  bound.get("form");
  bound.get("field");

  const predict = (types: Iterable<string>) =>
    Array.from(types)
      .flatMap((type) => bound.get(type).map((fnode) => `${fnode.element.id}: ${type} ${getTypeScore(fnode, type).toFixed(3)}`))
      .sort();

  return { forms: predict(formTypes), fields: predict(fieldTypes) };
};

type Field = { id: string; label: string; type: string; autocomplete: string };
const EMAIL: Field = { id: "email", label: "Email", type: "email", autocomplete: "username" };
const PASSWORD: Field = { id: "password", label: "Password", type: "password", autocomplete: "current-password" };
const NEW_PASSWORD: Field = { id: "new-password", label: "Create a password", type: "password", autocomplete: "new-password" };

const FORMS = {
  login: { title: "Log in", submit: "Log in", fields: [EMAIL, PASSWORD] },
  register: { title: "Create your account", submit: "Sign up", fields: [EMAIL, NEW_PASSWORD] },
  recovery: { title: "Reset your password", submit: "Reset password", fields: [EMAIL] },
};

const createField = ({ id, label, type, autocomplete }: Field) =>
  `<label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" autocomplete="${autocomplete}" />`;

const createForm = ({ title, submit, fields }: (typeof FORMS)[keyof typeof FORMS]) =>
  `<form id="form"><h1>${title}</h1>${fields.map((field) => `<div class="field">${createField(field)}</div>`).join("")}<button type="submit">${submit}</button></form>`;

/** Moves the content of every match in a root of its own */
const wrap = (selector: string) =>
  document.querySelectorAll(selector).forEach((el) => {
    const host = document.createElement("x-host");
    const content = el.outerHTML;
    el.replaceWith(host);
    attachShadowRoot(host, content);
  });

describe("Detection with the bundled model", () => {
  beforeAll(stubIdleCallback);

  beforeEach(() => {
    document.body.innerHTML = "";
    mockLayout();
  });

  afterEach(() => {
    shadowRegistry.stop();
    vi.restoreAllMocks();
  });

  describe.each(Object.entries(FORMS))("%s", (type, form) => {
    const render = (hosts?: string) => {
      document.body.innerHTML = `<main>${createForm(form)}</main>`;
      if (hosts) wrap(hosts);
      startRegistry();
      return detect();
    };

    test("should be detected", () => {
      const { forms, fields } = render();
      expect(forms[0]).toMatch(new RegExp(`^form: ${type}`));
      expect(fields.length).toBeGreaterThanOrEqual(form.fields.length);
    });

    test.each([
      ["the whole form", "form"],
      ["each field along with its label", ".field"],
      ["the submit button", "button"],
      ["the title", "h1"],
    ])("should give the same predictions with %s in a root", (_, hosts) => {
      const expected = render();
      shadowRegistry.stop();
      expect(render(hosts)).toEqual(expected);
    });
  });

  test("should ignore unrelated roots", () => {
    const login = createForm(FORMS.login);
    document.body.innerHTML = `<main>${login}</main>`;
    startRegistry();
    const expected = detect();
    shadowRegistry.stop();

    document.body.innerHTML = `<x-nav></x-nav><main>${login}</main>${"<x-card></x-card>".repeat(20)}`;
    attachShadowRoot(document.querySelector("x-nav")!, "<nav><h2>Create your account</h2><a>Sign up</a><button>Register</button></nav>");
    document.querySelectorAll("x-card").forEach((el) => attachShadowRoot(el, '<h3 class="title">Product</h3><button>Add to cart</button>'));
    startRegistry();
    expect(detect()).toEqual(expected);
  });
});
