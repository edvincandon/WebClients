import type { MaybeNull } from '@proton/pass/types/utils';

import {
    computeIconShift,
    isInvisible,
    lacksDefaultSlot,
    resolveInjectionAnchor,
    shouldCreateContainingBlock,
} from './icon.utils';

describe('resolveInjectionAnchor', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    test('should return the slot of inputs assigned to a named one', () => {
        document.body.innerHTML = '<x-login><input slot="user" /><input /></x-login>';
        const root = document.querySelector('x-login')!.attachShadow({ mode: 'open' });
        root.innerHTML = '<slot></slot><slot name="user"></slot>';

        const [slotted, input] = document.querySelectorAll('input');
        expect(resolveInjectionAnchor(slotted)).toBe(root.querySelector('[name="user"]'));
        expect(resolveInjectionAnchor(input)).toBe(input);
    });

    test('should follow slots forwarded to an inner component', () => {
        document.body.innerHTML = '<x-login><input slot="user" /></x-login>';
        const outer = document.querySelector('x-login')!.attachShadow({ mode: 'open' });
        outer.innerHTML = '<x-box><slot name="user" slot="control"></slot></x-box>';
        const inner = outer.querySelector('x-box')!.attachShadow({ mode: 'open' });
        inner.innerHTML = '<slot name="control"></slot>';

        expect(resolveInjectionAnchor(document.querySelector('input')!)).toBe(inner.querySelector('slot'));
    });

    test('should return input when no next sibling or sibling is not a label', () => {
        const input = document.createElement('input');
        const div = document.createElement('div');

        document.body.appendChild(input);
        expect(resolveInjectionAnchor(input)).toBe(input);

        document.body.appendChild(div);
        expect(resolveInjectionAnchor(input)).toBe(input);
    });

    test('should return label when next sibling is a label (floating label pattern)', () => {
        const input = document.createElement('input');
        const label = document.createElement('label');

        document.body.appendChild(input);
        document.body.appendChild(label);

        expect(resolveInjectionAnchor(input)).toBe(label);
    });
});

describe('lacksDefaultSlot', () => {
    test.each([
        ['a plain element', null, false],
        ['a component without slots', '<input />', true],
        ['a component with named slots only', '<slot name="input"></slot>', true],
        ['a component with a default slot', '<slot name="input"></slot><slot></slot>', false],
    ])('should handle %s', (_, content, expected) => {
        const el = document.createElement('div');
        if (content) el.attachShadow({ mode: 'open' }).innerHTML = content;
        expect(lacksDefaultSlot(el)).toBe(expected);
    });
});

describe('shouldCreateStackingContext', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    test('should return false when scroll parent is document.body', () => {
        document.body.innerHTML = `
            <form id="form">
                <div id="target"></div>
            </form>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;

        expect(shouldCreateContainingBlock(target, form, document.body)).toBe(false);
    });

    test('should return false when existing containing block found', () => {
        document.body.innerHTML = `
            <div id="scrollParent">
                <form id="form">
                    <div id="containingParent" style="position: relative;">
                        <div id="target"></div>
                    </div>
                </form>
            </div>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(false);
    });

    test('should return true when reaching form boundary without containing block', () => {
        document.body.innerHTML = `
            <div id="scrollParent" style="overflow-y: scroll;">
                <form id="form">
                    <div id="target"></div>
                </form>
            </div>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(true);
    });

    test('should return true when reaching scrollParent boundary without containing block', () => {
        document.body.innerHTML = `
            <div id="scrollParent" style="overflow-y: auto;">
                <form id="form">
                    <div id="wrapper">
                        <div id="target"></div>
                    </div>
                </form>
            </div>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(true);
    });

    test('should return true when scrollParent is inside form without containing block', () => {
        document.body.innerHTML = `
            <form id="form">
                <div id="scrollParent" style="overflow-y: auto;">
                    <div id="wrapper">
                        <div id="target"></div>
                    </div>
                </div>
            </form>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(true);
    });

    test('should return false when target itself creates containing block', () => {
        document.body.innerHTML = `
            <div id="scrollParent" style="overflow-y: scroll;">
                <form id="form">
                    <div id="target" style="position: relative;"></div>
                </form>
            </div>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(false);
    });

    test('should return false when parent has transform creating containing block', () => {
        document.body.innerHTML = `
            <div id="scrollParent" style="overflow-y: auto;">
                <form id="form">
                    <div id="transformParent" style="transform: translateX(0);">
                        <div id="target"></div>
                    </div>
                </form>
            </div>
        `;

        const form = document.getElementById('form')!;
        const target = document.getElementById('target')!;
        const scrollParent = document.getElementById('scrollParent')!;

        expect(shouldCreateContainingBlock(target, form, scrollParent)).toBe(false);
    });
});

describe('computeIconShift', () => {
    const rect = (left: number, width: number) => () => ({ left, width }) as DOMRect;
    const options = { x: 280, y: 10, radius: 10, maxShift: 150 };
    const { elementsFromPoint } = document;

    beforeEach(() => (document.body.innerHTML = ''));
    afterEach(() => {
        document.elementsFromPoint = elementsFromPoint;
        vi.restoreAllMocks();
    });

    test.each(['open', 'closed'] as const)(
        'should avoid elements next to an input directly under an %s root',
        (mode) => {
            const host = document.body.appendChild(document.createElement('x-input'));
            const root = host.attachShadow({ mode });
            root.innerHTML = '<input /><button>show</button>';

            const input = root.querySelector('input')!;
            const button = root.querySelector('button')!;
            button.getBoundingClientRect = rect(260, 40);
            root.elementsFromPoint = () => [button, input];
            document.elementsFromPoint = () => [host, document.body];

            expect(computeIconShift({ ...options, anchor: input, container: document.body })).toBe(30);
        }
    );

    test('should avoid elements over the host of the input', () => {
        const host = document.body.appendChild(document.createElement('x-input'));
        const button = document.body.appendChild(document.createElement('button'));
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<input />';

        const input = root.querySelector('input')!;
        button.getBoundingClientRect = rect(260, 40);
        root.elementsFromPoint = () => [input];
        document.elementsFromPoint = () => [button, host, document.body];

        expect(computeIconShift({ ...options, anchor: input, container: document.body })).toBe(30);
    });

    test.each([
        ['the input', 'input'],
        ['the component', 'x-field'],
    ])('should avoid buttons which a component renders over its slot, with %s as anchor', (_, selector) => {
        document.body.innerHTML = '<x-field><input /></x-field>';
        const host = document.querySelector('x-field')!;
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<slot></slot><button>clear</button>';

        const button = root.querySelector('button')!;
        button.getBoundingClientRect = rect(260, 40);
        /** Some browsers also return elements from outside of the root */
        root.elementsFromPoint = () => [button, host, document.body];
        document.elementsFromPoint = () => [host, document.body];

        const anchor = document.querySelector<HTMLElement>(selector)!;
        expect(computeIconShift({ ...options, anchor, container: document.body })).toBe(30);
    });

    test('should avoid buttons around the slot of a component', () => {
        document.body.innerHTML = '<x-field><x-input></x-input></x-field>';
        const field = document.querySelector('x-field')!.attachShadow({ mode: 'open' });
        field.innerHTML = '<div><slot></slot><button>clear</button></div>';
        const anchor = document.querySelector<HTMLElement>('x-input')!;
        const root = anchor.attachShadow({ mode: 'open' });
        root.innerHTML = '<input />';

        const button = field.querySelector('button')!;
        button.getBoundingClientRect = rect(260, 40);
        field.elementsFromPoint = () => [button, field.querySelector('div')!];
        root.elementsFromPoint = () => [root.querySelector('input')!];
        document.elementsFromPoint = () => [document.body];

        expect(computeIconShift({ ...options, anchor, container: document.body })).toBe(30);
    });

    test('should avoid buttons of a component which gets the slot of another one', () => {
        document.body.innerHTML = '<x-outer><input /></x-outer>';
        const outer = document.querySelector('x-outer')!.attachShadow({ mode: 'open' });
        outer.innerHTML = '<x-inner><slot></slot></x-inner>';
        const inner = outer.querySelector('x-inner')!.attachShadow({ mode: 'open' });
        inner.innerHTML = '<div><slot></slot><button>reveal</button></div><i>behind</i>';

        const button = inner.querySelector('button')!;
        button.getBoundingClientRect = rect(260, 40);
        const behind = inner.querySelector('i')!;
        behind.getBoundingClientRect = rect(200, 100);
        inner.elementsFromPoint = () => [button, inner.querySelector('div')!, behind];
        outer.elementsFromPoint = () => [outer.querySelector('x-inner')!];
        document.elementsFromPoint = () => [document.body];

        const anchor = document.querySelector('input')!;
        expect(computeIconShift({ ...options, anchor, container: document.body })).toBe(30);
    });

    test('should reveal elements ignoring the pointer around the host of the input', () => {
        document.body.innerHTML = '<div><x-input></x-input><i style="pointer-events: none"></i></div><p></p>';
        const root = document.querySelector('x-input')!.attachShadow({ mode: 'open' });
        root.innerHTML = '<input />';
        const icon = document.querySelector('i')!;

        const pointerEvents: string[] = [];
        root.elementsFromPoint = () => [];
        document.elementsFromPoint = () => {
            pointerEvents.push(icon.style.pointerEvents);
            return [];
        };

        computeIconShift({ ...options, anchor: root.querySelector('input')! });
        expect(new Set(pointerEvents)).toEqual(new Set(['auto']));
        expect(icon.style.pointerEvents).toBe('none');
    });

    /** The input belongs to the page, not to the component */
    test('should only check elements around slotted inputs', () => {
        document.body.innerHTML = '<main><x-field><input slot="input" /></x-field></main><aside><p></p></aside>';
        const root = document.querySelector('x-field')!.attachShadow({ mode: 'open' });
        root.innerHTML = '<div><slot name="input"></slot></div>';

        const getComputedStyle = vi.spyOn(window, 'getComputedStyle');
        const anchor = document.querySelector('input')!;
        /** Not supported by happy-dom */
        Object.defineProperty(anchor, 'assignedSlot', { value: root.querySelector('slot') });
        root.elementsFromPoint = () => [];
        document.elementsFromPoint = () => [];
        computeIconShift({ ...options, anchor });

        const checked = getComputedStyle.mock.calls.map(([el]) => el.localName);
        expect(checked).toEqual(['x-field', 'input']);
    });
});

describe('isInvisible', () => {
    /** happy-dom can't resolve `getComputedStyle(el, '::before')` and reports an unset
     * `background-image` as '' rather than 'none' (and an unset color as '', not transparent). */
    const pseudos: Map<HTMLElement, { before?: string; after?: string }> = new Map();
    const getComputedStyle = window.getComputedStyle.bind(window);

    beforeEach(() => {
        document.body.innerHTML = '';
        pseudos.clear();

        vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: MaybeNull<string>) => {
            if (pseudo === '::before' || pseudo === '::after') {
                const key = pseudo === '::before' ? 'before' : 'after';
                return { content: pseudos.get(el as HTMLElement)?.[key] ?? 'none' } as CSSStyleDeclaration;
            }

            const styles = getComputedStyle(el);
            return {
                display: styles.display,
                visibility: styles.visibility,
                opacity: styles.opacity,
                backgroundColor: styles.backgroundColor || 'rgba(0, 0, 0, 0)',
                backgroundImage: styles.backgroundImage || 'none',
            } as CSSStyleDeclaration;
        });
    });

    afterEach(() => vi.restoreAllMocks());

    const render = (html: string): HTMLElement => {
        // nosemgrep: insecure-innerhtml -- test only, `html` is a literal fixture of the spec
        document.body.innerHTML = html;
        return document.getElementById('el')!;
    };

    test('should treat `display: none` as invisible', () => {
        expect(isInvisible(render(`<div id="el" style="display: none;"></div>`))).toBe(true);
    });

    test('should treat `visibility: hidden` as invisible', () => {
        expect(isInvisible(render(`<div id="el" style="visibility: hidden;"></div>`))).toBe(true);
    });

    test('should treat `opacity: 0` as invisible', () => {
        expect(isInvisible(render(`<div id="el" style="opacity: 0;"></div>`))).toBe(true);
    });

    test('should treat an empty transparent div as invisible', () => {
        expect(isInvisible(render(`<div id="el"></div>`))).toBe(true);
    });

    test('should treat an empty transparent span as invisible', () => {
        expect(isInvisible(render(`<span id="el"></span>`))).toBe(true);
    });

    test('should not treat a div with a background color as invisible', () => {
        expect(isInvisible(render(`<div id="el" style="background-color: rgb(1, 2, 3);"></div>`))).toBe(false);
    });

    test('should not treat a div with a background image as invisible', () => {
        expect(isInvisible(render(`<div id="el" style="background-image: url(x.png);"></div>`))).toBe(false);
    });

    test('should not treat a div with text content as invisible', () => {
        expect(isInvisible(render(`<div id="el">hello</div>`))).toBe(false);
    });

    test('should not treat a div with child elements as invisible', () => {
        expect(isInvisible(render(`<div id="el"><span>child</span></div>`))).toBe(false);
    });

    test('should not treat a div with `::before` pseudo content as invisible', () => {
        const el = render(`<div id="el"></div>`);
        pseudos.set(el, { before: '_' });
        expect(isInvisible(el)).toBe(false);
    });

    test('should not treat a div with `::after` pseudo content as invisible', () => {
        const el = render(`<div id="el"></div>`);
        pseudos.set(el, { after: '_' });
        expect(isInvisible(el)).toBe(false);
    });

    test('should not treat an empty transparent `<i>` as invisible', () => {
        expect(isInvisible(render(`<i id="el"></i>`))).toBe(false);
    });
});
