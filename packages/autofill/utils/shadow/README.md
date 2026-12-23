# Shadow root registry

`querySelectorAll`, `MutationObserver` and `closest` do not cross shadow roots. This module keeps a list of the shadow roots of a page, so that detection can find the fields in them.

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

- **The page cannot see it.** We do not patch `attachShadow` or change the DOM.
- **Detection never searches the page for roots.** It reads the list, which the registry updates in the background.
- **Do not block the page.** Work runs when the browser is idle, in slices of about 4ms. Only the first scan of custom elements is synchronous.
- **No change on pages without shadow roots.** The helpers in `tree.ts` use the native methods.

## How roots are found

| When | How |
| --- | --- |
| On start | Custom elements first, right away. Then every element allowed to host a root, in slices. |
| Elements are added | Only these are scanned, not the whole page. |
| A root is attached to an element already in the page | No mutation or event reports it. We watch the size of host candidates: a visible form takes space. |
| None of the above | The user hovers or focuses the element. |

## Words

- **Shadow host**: an element which has a shadow root. A **host candidate** may have one.
- **Composed**: a shadow root is a child of its host. `shadowPiercing*` helpers were there before and mean the same.
- **Flat tree**: what is rendered, slotted elements are in their slot.
- **Tree order**: the order of the elements in the page.

## Files

- `hosts.ts`: which elements can have a root, and how to read it, closed roots included.
- `watcher.ts`: watches the size of elements which may get a root later.
- `registry.ts`: the list itself. Relies on `scheduler.ts` (when to work), `scanner.ts` (scans elements) and `mutations.ts` (mutations not processed yet).
- `tree.ts`: `composedQueryAll`, `composedParent`, `flatTreeText`... the native DOM methods, extended to shadow roots.
- `host-index.ts`: the roots a query must search, grouped by the tree of their host.
- `clusters.ts`: groups fields into forms when some are in shadow roots and others are not.

## Known limits

- A root attached late to a built-in element with content, or with a `position: fixed` form, is only found on hover or focus.
- At most 128 empty built-in elements and 128 custom elements are watched at once: past that, late roots are only found on hover or focus.
- Very large pages take longer to scan: in a page of 100,000 elements, a root is found after about 1.5s.
- Closed roots cannot be read on Safari before version 26.

## Before changing this

- Reading a DOM property from a content-script is slow, on Firefox above all. An `instanceof` in the scan made it 4x slower. Measure in a real extension, not in a page.
- `COMMON_TAGS` in `hosts.ts` is sorted by frequency on purpose.
- Run `pnpm test`: each file has its spec, `clustering.spec.ts` covers `clusters.ts`. `rules/v1/index.spec.ts` checks that a form gets the same predictions with & without shadow roots.
- Keep `getHostSelector` in `host-index.ts`: detection is slower with tag names alone on pages with thousands of `div`. It is 5 times slower if we sort the results instead.
