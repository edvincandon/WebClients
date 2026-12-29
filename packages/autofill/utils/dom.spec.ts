import { beforeEach, describe, expect, test } from "vitest";

import { attachShadowRoot, ids, query } from "../tests/dom";
import { getCommonAncestor, getLabelFor, pruneNested } from "./dom";

describe("DOM utils in shadow roots", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("`getLabelFor`", () => {
    test("should prefer the label in the same root", () => {
      document.body.innerHTML = '<label for="email" id="other"></label><x-field></x-field>';
      const root = attachShadowRoot(query("x-field"), '<label for="email" id="own"></label><input id="email" />');
      expect(getLabelFor(query("input", root))?.id).toBe("own");
    });

    test("should find a label targeting the host", () => {
      document.body.innerHTML = '<label for="email" id="host-label"></label><section><x-field id="email"></x-field></section>';
      const root = attachShadowRoot(query("x-field"), '<input id="inner" />');
      expect(getLabelFor(query("input", root))?.id).toBe("host-label");
    });

    test("should find a label wrapping the host", () => {
      document.body.innerHTML = '<label id="wrapper"><x-field></x-field></label>';
      const root = attachShadowRoot(query("x-field"), "<input />");
      expect(getLabelFor(query("input", root))?.id).toBe("wrapper");
    });
  });

  describe("`getCommonAncestor`", () => {
    test("should find the ancestor of elements in sibling roots", () => {
      document.body.innerHTML = '<div id="form"><x-email></x-email><x-password></x-password></div>';
      const email = query("input", attachShadowRoot(query("x-email"), "<p><input /></p>"));
      const password = query("input", attachShadowRoot(query("x-password"), "<p><input /></p>"));
      expect(getCommonAncestor(email, password).id).toBe("form");
    });

    test("should stay in the root when both elements are in there", () => {
      document.body.innerHTML = "<x-login></x-login>";
      const root = attachShadowRoot(query("x-login"), '<div id="own"><p><input id="a" /></p><input id="b" /></div>');
      expect(getCommonAncestor(query("#a", root), query("#b", root)).id).toBe("own");
    });
  });

  test("`pruneNested` should keep the outermost elements across roots", () => {
    document.body.innerHTML = '<main id="outer"><x-login></x-login></main><aside id="other"></aside>';
    const inner = query("form", attachShadowRoot(query("x-login"), '<form id="inner"></form>'));
    expect(ids(pruneNested([inner, query("#outer"), query("#other")]))).toEqual(["outer", "other"]);
  });
});
