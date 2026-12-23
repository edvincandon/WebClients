# Shadow root registry

The browser hides what is inside a shadow root from `querySelectorAll`, `MutationObserver` and `closest`. This module keeps an up-to-date list of the shadow roots of a page, so that detection can look for fields in them.

```ts
import { shadowRegistry } from "@protontech/autofill/utils/shadow";

shadowRegistry.start(() => {
  /* a root with fields appeared, changed or went away */
});

shadowRegistry.roots; /* every known root */
shadowRegistry.fieldRoots; /* only the ones holding an input */
shadowRegistry.stop();
```

There is one registry per frame. The content-script starts and stops it, the detectors read from it. It is not a cache: do not clear it between two detection runs.

## Rules

- **Invisible to the page.** We never patch `attachShadow`, nor leave a trace in the DOM.
- **Detection never searches for roots.** It reads the list, which is kept up to date in the background.
- **Never block the page.** Work is done when the browser is idle, in slices of about 4ms.
- **Pages without shadow roots change nothing.** The helpers in `tree.ts` fall back to the native methods.

## How roots are found

| When | How |
| --- | --- |
| On start | Custom elements first, right away. Then every element allowed to host a root, in slices. |
| Elements are added | Only these are scanned, not the whole page. |
| A root is attached to an element already in the page | The browser tells nobody. We watch the size of likely hosts: a visible form takes space. |
| None of the above | The user hovers or focuses the element. |

## Files

- `hosts.ts`: which elements can host a root, and how to read it, closed ones included.
- `watcher.ts`: watches the size of elements which may get a root later.
- `registry.ts`: the list itself. Relies on `scheduler.ts` (when to work), `scanner.ts` (going through elements) and `mutations.ts` (page changes left to go through).
- `tree.ts`: `composedQueryAll`, `composedParent`, `composedText`... the native DOM methods, but going through shadow roots.

## Known limits

- A root attached late to an element which already has content, or holding a `position: fixed` form, is only found on hover or focus.
- In a scope of more than 10,000 possible hosts, so is a closed root on a plain element (`div`, `section`...) with content.
- Closed roots cannot be read on Safari before version 26.

## Before changing this

- Reading a DOM property from a content-script is slow, on Firefox above all. An `instanceof` in the scan made it 4x slower. Measure in a real extension, not in a page.
- `COMMON_TAGS` in `hosts.ts` is sorted by frequency on purpose.
- Tests are in `pass-extension`: `detector.shadow.spec.ts`, `detector.composed.spec.ts` and `client.observer.spec.ts`.
