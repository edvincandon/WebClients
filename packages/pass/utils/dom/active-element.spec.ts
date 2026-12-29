import { getActiveElement, isActiveElement } from './active-element';

vi.mock('@protontech/autofill/utils/shadow/hosts', async (load) => ({
    ...(await load<object>()),
    getShadowRoot: (el: Element) => closedRoots.get(el) ?? null,
}));

const closedRoots = new WeakMap<Element, ShadowRoot>();

const attach = (host: Element, html: string) => {
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = html;
    closedRoots.set(host, root);
    return root;
};

/** The test environment does not set `activeElement` across closed roots */
const setActive = (root: Document | ShadowRoot, el: Element) =>
    vi.spyOn(root, 'activeElement', 'get').mockReturnValue(el);

describe('active element', () => {
    afterEach(() => vi.restoreAllMocks());

    test('should find the focused element in nested closed roots', () => {
        document.body.innerHTML = '<x-app></x-app>';
        const app = document.querySelector('x-app')!;
        const outer = attach(app, '<x-field></x-field>');
        const inner = attach(outer.querySelector('x-field')!, '<input />');
        const input = inner.querySelector('input')!;

        setActive(document, app);
        setActive(outer, inner.host);
        setActive(inner, input);
        vi.spyOn(document, 'hasFocus').mockReturnValue(true);

        expect(getActiveElement()).toBe(input);
        expect(isActiveElement(input)).toBe(true);
        expect(isActiveElement(document.body)).toBe(false);
    });

    test('should return the host when nothing is focused in its root', () => {
        document.body.innerHTML = '<x-app></x-app>';
        const app = document.querySelector('x-app')!;
        const root = attach(app, '<input />');
        setActive(document, app);
        vi.spyOn(root, 'activeElement', 'get').mockReturnValue(null);
        expect(getActiveElement()).toBe(app);
    });
});
