import { flagOverride } from '@protontech/autofill';
import { resolveFormClusters } from '@protontech/autofill/utils/clustering';
import { getLabelFor } from '@protontech/autofill/utils/dom';
import {
    composedClosest,
    composedCompare,
    composedContains,
    composedCount,
    composedParent,
    composedQuery,
    composedQueryAll,
    composedText,
    renderedParent,
    shadowRegistry,
} from '@protontech/autofill/utils/shadow';
import { clearVisibilityCache, isVisibleForm } from '@protontech/autofill/utils/visible';

const attach = (host: Element, html: string) => {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return root;
};

const el = <T extends HTMLElement>(selector: string, scope: ParentNode = document) => scope.querySelector<T>(selector)!;
const ids = (els: Element[]) => els.map(({ id }) => id);

describe('Composed tree', () => {
    /** Custom elements are resolved synchronously on start, as long as there is time left */
    const start = () => {
        const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
        shadowRegistry.start(() => {});
        clock.mockRestore();
    };

    beforeAll(() => {
        vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
        vi.stubGlobal('cancelIdleCallback', clearTimeout);
    });

    beforeEach(() => {
        document.body.innerHTML = '';
        clearVisibilityCache();
    });

    afterEach(() => shadowRegistry.stop());
    afterAll(() => vi.unstubAllGlobals());

    describe('`composedQueryAll`', () => {
        test('should be native without any root', () => {
            document.body.innerHTML = '<input id="a" /><p><input id="b" /></p>';
            start();
            expect(ids(composedQueryAll(document, 'input'))).toEqual(['a', 'b']);
            expect(composedCount(document, 'input')).toBe(2);
        });

        test('should return elements in page order, nested roots included', () => {
            document.body.innerHTML = '<input id="a" /><x-one></x-one><input id="d" /><x-two></x-two><input id="f" />';
            const one = attach(el('x-one'), '<input id="b" /><x-deep></x-deep>');
            attach(el('x-deep', one), '<input id="c" />');
            attach(el('x-two'), '<input id="e" />');
            start();

            expect(ids(composedQueryAll(document, 'input'))).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
            expect(composedCount(document, 'input')).toBe(6);
            expect(ids(composedQueryAll(one, 'input'))).toEqual(['b', 'c']);
        });

        test('should return a host once when it matches, before its content', () => {
            document.body.innerHTML = '<x-field id="host"></x-field>';
            attach(el('x-field'), '<input id="input" />');
            start();
            expect(ids(composedQueryAll(document, 'x-field, input'))).toEqual(['host', 'input']);
        });

        test('should look into the root of the scope, then its children', () => {
            document.body.innerHTML = '<x-form><input id="slotted" /></x-form><input id="outside" />';
            attach(el('x-form'), '<input id="own" /><slot></slot>');
            start();
            expect(ids(composedQueryAll(el('x-form'), 'input'))).toEqual(['own', 'slotted']);
        });

        test('should support any id, class or number of hosts', async () => {
            document.body.innerHTML = Array.from({ length: 40 }, (_, i) => `<div id="1:${i}" class="a/b [c]"></div>`).join('');
            document.querySelectorAll('div').forEach((host, i) => attach(host, `<input id="${i}" />`));
            start();
            await vi.waitFor(() => expect(shadowRegistry.fieldRoots.size).toBe(40));
            expect(ids(composedQueryAll(document, 'input'))).toEqual(Array.from({ length: 40 }, (_, i) => `${i}`));
        });

        test('should follow page changes', async () => {
            document.body.innerHTML = '<x-one></x-one><x-two></x-two>';
            attach(el('x-one'), '<input id="a" />');
            attach(el('x-two'), '<input id="b" />');
            start();
            expect(ids(composedQueryAll(document, 'input'))).toEqual(['a', 'b']);

            document.body.append(el('x-one'));
            await Promise.resolve();
            expect(ids(composedQueryAll(document, 'input'))).toEqual(['b', 'a']);
        });

        test('should find a submit button in a root next to fields in the page', () => {
            document.body.innerHTML = '<form><input /><x-button></x-button></form>';
            attach(el('x-button'), '<button id="submit">Login</button>');
            start();
            expect(composedQuery(el('form'), 'button')?.id).toBe('submit');
        });
    });

    describe('Relations', () => {
        test('should go through roots', () => {
            document.body.innerHTML = '<form><x-field></x-field></form>';
            const root = attach(el('x-field'), '<p><input /></p>');
            const input = el('input', root);

            expect(composedParent(input)).toBe(el('p', root));
            expect(composedParent(el('p', root))).toBe(el('x-field'));
            expect(composedParent(document.documentElement)).toBe(null);
            expect(composedClosest(input, 'form')).toBe(el('form'));
            expect(composedContains(el('form'), input)).toBe(true);
            expect(composedContains(el('p', root), el('form'))).toBe(false);
        });

        test('should resolve the rendered parent of slotted elements', () => {
            document.body.innerHTML = '<x-dialog><input /></x-dialog>';
            const root = attach(el('x-dialog'), '<div><slot></slot></div>');
            /** Not implemented in happy-dom */
            Object.defineProperty(el('input'), 'assignedSlot', { value: el('slot', root) });
            expect(renderedParent(el('input'))).toBe(el('slot', root));
            expect(composedParent(el('input'))).toBe(el('x-dialog'));
        });
    });

    describe('`composedCompare`', () => {
        test('should sort elements of different roots in page order', () => {
            document.body.innerHTML = '<x-one></x-one><input id="c" /><x-two></x-two>';
            const one = attach(el('x-one'), '<input id="a" /><x-deep></x-deep>');
            const deep = attach(el('x-deep', one), '<input id="b" />');
            const two = attach(el('x-two'), '<input id="d" /><input id="e" />');

            const fields = [el('#e', two), el('#c'), el('#b', deep), el('#d', two), el('#a', one)];
            expect(ids(fields.sort(composedCompare))).toEqual(['a', 'b', 'c', 'd', 'e']);
        });

        test('should sort a host before its content', () => {
            document.body.innerHTML = '<x-one></x-one>';
            const input = el('input', attach(el('x-one'), '<input />'));
            expect(composedCompare(el('x-one'), input)).toBe(-1);
            expect(composedCompare(input, el('x-one'))).toBe(1);
            expect(composedCompare(input, input)).toBe(0);
        });
    });

    describe('Text', () => {
        test('should read the text of nested roots & slots', () => {
            document.body.innerHTML = '<x-label></x-label><x-button>Sign up</x-button>';
            const label = attach(el('x-label'), '<style>p {}</style><p>Your</p><x-text></x-text>');
            attach(el('x-text', label), 'email');
            const button = attach(el('x-button'), '<button><slot></slot></button>');
            start();

            expect(composedText(el('x-label'))).toBe('Your email');
            expect(composedText(el('button', button))).toBe('Sign up');
        });

        /** reddit.com: the `*` of required fields is in the root, the label is slotted */
        test('should read slots sitting next to some text', () => {
            document.body.innerHTML = '<x-field><span slot="label">Email or username</span></x-field>';
            const root = attach(el('x-field'), '<label><slot name="label"></slot><span>*</span></label><input />');
            start();

            expect(composedText(getLabelFor(el('input', root))!)).toBe('Email or username *');
        });

        test('should keep the full text of large elements', () => {
            document.body.innerHTML = '<x-page></x-page>';
            const root = attach(el('x-page'), `<main>${'<p>text</p>'.repeat(200)}<slot></slot>last</main>`);
            start();

            expect(composedText(el('main', root))).toContain('last');
        });
    });

    describe('Labels', () => {
        test('should prefer the label in the same root', () => {
            document.body.innerHTML = '<label for="email" id="other"></label><x-field></x-field>';
            const root = attach(el('x-field'), '<label for="email" id="own"></label><input id="email" />');
            expect(getLabelFor(el('input', root))?.id).toBe('own');
        });

        test('should resolve a label targeting the host', () => {
            document.body.innerHTML = '<label for="email" id="host-label"></label><section><x-field id="email"></x-field></section>';
            const root = attach(el('x-field'), '<input id="inner" />');
            expect(getLabelFor(el('input', root))?.id).toBe('host-label');
        });
    });

    describe('Forms', () => {
        /** No layout in the test environment */
        const rect = { x: 0, y: 0, top: 10, left: 10, right: 210, bottom: 60, width: 200, height: 50 } as DOMRect;

        beforeEach(() => {
            vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);
            vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50);
            vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList);
            vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
            vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1024);
            vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(768);
        });

        afterEach(() => vi.restoreAllMocks());

        test('should cluster fields sitting in different roots', () => {
            document.body.innerHTML = '<main><div id="form"><x-email></x-email><x-password></x-password></div></main>';
            attach(el('x-email'), '<input type="email" />');
            attach(el('x-password'), '<input type="password" />');
            start();
            expect(ids(resolveFormClusters(document))).toEqual(['form']);
        });

        test('should not lose fields when all they share is the page', () => {
            document.body.innerHTML = '<div id="light"><p><input type="email" /></p><p><input type="password" /></p></div><x-search></x-search>';
            attach(el('x-search'), '<div><input type="text" /></div>');
            start();
            expect(ids(resolveFormClusters(document))).toContain('light');
        });

        test('should still cluster the page when roots have too many fields', () => {
            document.body.innerHTML = '<main><div id="light"><input type="email" /><input type="password" /></div></main><x-table></x-table>';
            attach(el('x-table'), '<input type="text" />'.repeat(60));
            start();
            expect(ids(resolveFormClusters(document))).toEqual(['light']);
        });

        test('should not consider a form without inputs, unless set by a website rule', () => {
            document.body.innerHTML = '<x-form></x-form><x-login></x-login>';
            const form = el('form', attach(el('x-form'), '<form><x-custom-input></x-custom-input></form>'));
            const login = el('form', attach(el('x-login'), '<form><input type="email" /></form>'));
            start();
            expect(isVisibleForm(login)).toBe(true);
            expect(isVisibleForm(form)).toBe(false);

            flagOverride({ form, formType: 'login', fields: [] });
            expect(isVisibleForm(form)).toBe(true);
        });
    });
});
