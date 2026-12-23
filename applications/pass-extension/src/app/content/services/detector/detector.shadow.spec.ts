import type { ShadowRegistry } from '@protontech/autofill/utils/shadow';

const LOGIN = '<input type="email" /><input type="password" />';

/** `ResizeObserver` never fires without a layout: `resize` stands for the browser */
const resizeObservers = new Set<ResizeObserverMock>();
class ResizeObserverMock {
    targets = new Set<Element>();

    constructor(private callback: (entries: { target: Element }[]) => void) {
        resizeObservers.add(this);
    }

    observe = (el: Element) => this.targets.add(el);
    unobserve = (el: Element) => this.targets.delete(el);
    disconnect = () => resizeObservers.delete(this);
    resize = (target: Element) => this.targets.has(target) && this.callback([{ target }]);
}

const resize = (el: Element) => resizeObservers.forEach((observer) => observer.resize(el));
const watched = () => Array.from(resizeObservers).flatMap(({ targets }) => Array.from(targets));

const closedRoots = new WeakMap<Element, ShadowRoot>();

const attach = (host: Element, html: string, mode: ShadowRootMode = 'closed') => {
    const root = host.attachShadow({ mode });
    root.innerHTML = html;
    closedRoots.set(host, root);
    return root;
};

const append = (tag: string, parent: ParentNode = document.body) => {
    const el = document.createElement(tag);
    parent.append(el);
    return el;
};

const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

describe('`shadowRegistry`', () => {
    let registry: ShadowRegistry;
    const onChange = vi.fn();

    beforeAll(async () => {
        vi.stubGlobal('ResizeObserver', ResizeObserverMock);
        vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
        vi.stubGlobal('cancelIdleCallback', clearTimeout);
        vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot: (el: Element) => closedRoots.get(el) ?? null } });

        /** The closed root API is resolved on load */
        vi.resetModules();
        registry = (await import('@protontech/autofill/utils/shadow')).shadowRegistry;
    });

    beforeEach(() => {
        document.body.innerHTML = '';
        onChange.mockClear();
    });

    afterEach(() => registry.stop());
    afterAll(() => vi.unstubAllGlobals());

    describe('on start', () => {
        test('should do nothing until started', async () => {
            attach(append('x-login'), LOGIN);
            await settle();
            expect(registry.roots.size).toBe(0);
        });

        test('should resolve custom elements synchronously', () => {
            const root = attach(append('x-login'), LOGIN);
            const clock = vi.spyOn(performance, 'now').mockReturnValue(0); /** Never run out of time */
            registry.start(onChange);
            clock.mockRestore();
            expect(registry.fieldRoots.has(root)).toBe(true);
            expect(onChange).not.toHaveBeenCalled();
        });

        test('should notify about fields found synchronously', async () => {
            attach(append('x-login'), LOGIN);
            registry.start(onChange);
            await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
        });

        test.each(['open', 'closed'] as const)('should resolve %s roots on plain elements', async (mode) => {
            const host = append('div');
            host.innerHTML = '<p>fallback</p>';
            const root = attach(host, LOGIN, mode);
            registry.start(onChange);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should resolve deeply nested roots', async () => {
            let parent: ParentNode = document.body;
            for (let i = 0; i < 50; i++) parent = attach(append(i % 2 ? 'div' : 'x-nested', parent), '');
            (parent as ShadowRoot).innerHTML = LOGIN;

            registry.start(onChange);
            await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(1));
            expect(registry.roots.size).toBe(50);
        });

        test('should tell roots with input candidates apart', () => {
            attach(append('x-icon'), '<i></i>');
            attach(append('x-token'), '<input type="hidden" /><input type="checkbox" /><button>ok</button>');
            registry.start(onChange);
            expect(registry.roots.size).toBe(2);
            expect(registry.fieldRoots.size).toBe(0);
        });

        test('should ignore our own elements', async () => {
            attach(append('protonpass-control-abc'), LOGIN);
            registry.start(onChange);
            await settle();
            expect(registry.roots.size).toBe(0);
        });
    });

    describe('on page changes', () => {
        beforeEach(async () => {
            registry.start(onChange);
            await settle();
            onChange.mockClear();
        });

        test('should not notify when there is nothing to detect', async () => {
            append('div').innerHTML = '<p>hello</p>';
            attach(append('x-icon'), '<i></i>');
            await settle();
            expect(registry.roots.size).toBe(1);
            expect(onChange).not.toHaveBeenCalled();
        });

        test('should resolve added hosts, even without light children', async () => {
            const root = attach(append('div'), LOGIN);
            await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
            expect(registry.fieldRoots.has(root)).toBe(true);
        });

        test('should resolve hosts nested in an added subtree', async () => {
            const wrapper = document.createElement('section');
            const root = attach(append('div', append('p', wrapper)), LOGIN);
            document.body.append(wrapper);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should resolve hosts added to an already scanned element', async () => {
            const wrapper = append('section');
            append('p', wrapper);
            await settle();
            const root = attach(append('div', wrapper), LOGIN);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should detect fields added to & removed from a known root', async () => {
            const root = attach(append('x-steps'), '<p>step 1</p>');
            await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));

            root.innerHTML = LOGIN;
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
            onChange.mockClear();

            root.innerHTML = '<p>done</p>';
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(false));
            expect(onChange).toHaveBeenCalled();
        });

        test('should detect hidden inputs turned into candidates', async () => {
            const root = attach(append('x-field'), '<input type="hidden" />');
            await vi.waitFor(() => expect(registry.roots.has(root)).toBe(true));
            root.querySelector('input')!.setAttribute('type', 'text');
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should forget removed hosts & resolve them again', async () => {
            const host = append('x-login');
            const root = attach(host, LOGIN);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));

            host.remove();
            await vi.waitFor(() => expect(registry.roots.size).toBe(0));
            expect(registry.fieldRoots.size).toBe(0);

            document.body.append(host);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should catch up after too many mutations', async () => {
            const known = attach(append('x-app'), '<main></main>');
            await vi.waitFor(() => expect(registry.roots.has(known)).toBe(true));

            for (let i = 0; i < 5_000; i++) append('b');
            const light = attach(append('div'), LOGIN);
            const nested = attach(append('div', known.querySelector('main')!), LOGIN);

            await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(2), { timeout: 5_000 });
            expect(registry.fieldRoots.has(light)).toBe(true);
            expect(registry.fieldRoots.has(nested)).toBe(true);
        });
    });

    describe('late `attachShadow`', () => {
        test('should resolve a mount point when it is resized', async () => {
            const host = append('div');
            registry.start(onChange);
            await settle();

            const root = attach(host, LOGIN);
            resize(host);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
            expect(watched()).not.toContain(host);
        });

        test('should resolve an inline element when its parent is resized', async () => {
            const parent = append('section');
            const host = append('x-late', parent);
            registry.start(onChange);
            await settle();

            const root = attach(host, LOGIN);
            resize(parent);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });

        test('should resolve every element of a tag when one of them is upgraded', async () => {
            const hosts = Array.from({ length: 20 }, () => append('x-late', append('section')));
            registry.start(onChange);
            await settle();
            expect(watched().filter((el) => el.localName === 'x-late').length).toBeLessThan(hosts.length);

            hosts.forEach((host) => attach(host, LOGIN));
            resize(hosts[0]);
            await vi.waitFor(() => expect(registry.fieldRoots.size).toBe(hosts.length));
        });

        test('should not let components starve mount points', async () => {
            for (let i = 0; i < 1_000; i++) append(`x-late-${i}`);
            const host = append('div');
            registry.start(onChange);
            await vi.waitFor(() => expect(watched()).toContain(host));
        });

        test('should resolve on user interaction, down to nested roots', async () => {
            const host = append('div');
            host.innerHTML = '<p>loading</p>';
            registry.start(onChange);
            await settle();

            const outer = attach(host, '<div>loading</div>');
            const inner = attach(outer.querySelector('div')!, LOGIN);
            /** Browsers re-target to the outermost host, happy-dom does not */
            host.dispatchEvent(new Event('focusin', { bubbles: true, composed: true }));
            await vi.waitFor(() => expect(registry.fieldRoots.has(inner)).toBe(true));
        });

        test('should resolve on interactions which do not leave a known root', async () => {
            const app = attach(append('x-app'), '<main><div>loading</div></main>');
            registry.start(onChange);
            await settle();

            const host = app.querySelector('div')!;
            const root = attach(host, LOGIN);
            /** Not composed: same as an event whose `relatedTarget` is in that root */
            host.dispatchEvent(new Event('pointerover', { bubbles: true }));
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });
    });

    describe('on stop', () => {
        test('should release everything', async () => {
            append('div');
            const known = attach(append('x-app'), LOGIN);
            registry.start(onChange);
            await settle();

            registry.stop();
            onChange.mockClear();
            expect(registry.roots.size).toBe(0);
            expect(registry.fieldRoots.size).toBe(0);
            expect(resizeObservers.size).toBe(0);

            attach(append('div'), LOGIN);
            known.innerHTML = LOGIN;
            known.dispatchEvent(new Event('pointerover', { bubbles: true, composed: true }));
            await settle();
            expect(registry.roots.size).toBe(0);
            expect(onChange).not.toHaveBeenCalled();
        });

        test('should not go on when stopped by a listener', async () => {
            for (let i = 0; i < 2_000; i++) append('div').append('text');
            attach(append('x-app'), LOGIN);

            const onStop = vi.fn(() => registry.stop());
            registry.start(onStop);
            await vi.waitFor(() => expect(onStop).toHaveBeenCalled());

            const idle = vi.spyOn(globalThis, 'requestIdleCallback');
            await settle(300);
            expect(idle).not.toHaveBeenCalled();
            idle.mockRestore();
        });

        test('should resolve everything again on restart', async () => {
            const host = append('div');
            host.innerHTML = '<p>fallback</p>';
            const root = attach(host, LOGIN, 'open');
            registry.start(onChange);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));

            registry.stop();
            registry.start(onChange);
            await vi.waitFor(() => expect(registry.fieldRoots.has(root)).toBe(true));
        });
    });
});
