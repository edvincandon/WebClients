import { vi } from "vitest";

import { shadowRegistry } from "../utils/shadow/registry";

export const attachShadowRoot = (host: Element, html: string, mode: ShadowRootMode = "open") => {
  const root = host.attachShadow({ mode });
  root.innerHTML = html;
  return root;
};

export const query = <T extends HTMLElement>(selector: string, scope: ParentNode = document) => scope.querySelector<T>(selector)!;
export const ids = (els: Element[]) => els.map(({ id }) => id);

export const stubIdleCallback = () => {
  vi.stubGlobal("requestIdleCallback", (fn: () => void) => setTimeout(fn, 0));
  vi.stubGlobal("cancelIdleCallback", clearTimeout);
};

/** `ResizeObserver` never fires without a layout: `resize` fires it by hand */
export const mockResizeObserver = () => {
  const observers = new Set<ResizeObserverMock>();

  class ResizeObserverMock {
    targets = new Set<Element>();

    constructor(private callback: (entries: { target: Element }[]) => void) {
      observers.add(this);
    }

    observe = (el: Element) => this.targets.add(el);
    unobserve = (el: Element) => this.targets.delete(el);
    disconnect = () => observers.delete(this);
    resize = (target: Element) => this.targets.has(target) && this.callback([{ target }]);
  }

  vi.stubGlobal("ResizeObserver", ResizeObserverMock);

  return {
    observers,
    watched: () => Array.from(observers).flatMap(({ targets }) => Array.from(targets)),
    resize: (el: Element) => observers.forEach((observer) => observer.resize(el)),
  };
};

/** Custom elements are processed synchronously on start, while there is time left */
export const startRegistry = () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  shadowRegistry.start(() => {});
  clock.mockRestore();
};

/** No layout in the test environment: every element is a visible 200x50 box */
export const mockLayout = () => {
  const rect = { x: 0, y: 0, top: 10, left: 10, right: 210, bottom: 60, width: 200, height: 50 } as DOMRect;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50);
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768);
};
