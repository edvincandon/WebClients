import type { Fnode } from "@protontech/fathom";
import { afterEach, beforeAll, describe, expect, test } from "vitest";

import { attachShadowRoot, query, startRegistry, stubIdleCallback } from "../../tests/dom";
import { shadowRegistry } from "../../utils/shadow/registry";
import { haystackMFA } from "./abstract.form";

describe("Form features", () => {
  beforeAll(stubIdleCallback);
  afterEach(() => shadowRegistry.stop());

  test("`haystackMFA` should include the text of shadow roots", () => {
    document.body.innerHTML = "<x-otp></x-otp>";
    attachShadowRoot(query("x-otp"), "<p>Enter the code from your authenticator app</p><input />");
    startRegistry();

    const [text] = haystackMFA.compute({ formTextHaystack: [], maybeMFA: true, form: query("x-otp") }, {} as Fnode);
    expect(text).toContain("authenticator");
  });
});
