import type { FieldHandle } from '../../form/field';
import { createIconController } from './icon.controller';

vi.mock('../../../../../lib/message/send-message');
vi.mock('../custom-elements/ProtonPassControl.raw.scss', () => ({ default: '' }));

const TAG = 'protonpass-control-test';

const attach = (host: Element, html: string) => {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return root;
};

describe('createIconController', () => {
    const observe = vi.fn();
    const icons: NonNullable<ReturnType<typeof createIconController>>[] = [];

    const createIcon = (input: HTMLInputElement, anchor: HTMLElement = input) => {
        const form = { element: document.body, zIndex: 1, fields: new Map(), scrollParent: () => document.body };
        const field = {
            element: input,
            getAnchor: () => ({ element: anchor }),
            getFormHandle: () => form,
            setIcon: vi.fn(),
        };
        const icon = createIconController({
            field: field as unknown as FieldHandle,
            mainFrame: true,
            tag: TAG,
            onClick: vi.fn(),
            onDetach: vi.fn(),
        });
        icons.push(icon!);
    };

    const observed = () => observe.mock.calls.map(([target]) => target);

    beforeEach(() => {
        observe.mockClear();
        vi.stubGlobal(
            'MutationObserver',
            class {
                observe = observe;
                disconnect = vi.fn();
            }
        );
    });

    afterEach(() => {
        icons.splice(0).forEach((icon) => icon.detach());
        vi.unstubAllGlobals();
    });

    test('should inject in the box of the input', () => {
        document.body.innerHTML = '<div><p><input /></p></div>';
        const box = document.querySelector('div')!;
        createIcon(document.querySelector('input')!, box);
        expect(box.lastElementChild!.localName).toBe(TAG);
        expect(observed()).toContain(box);
    });

    test('should inject next to the slot of a slotted input', () => {
        document.body.innerHTML = '<x-field><input slot="input" /></x-field>';
        const host = document.querySelector<HTMLElement>('x-field')!;
        const root = attach(host, '<div><slot name="input"></slot></div>');
        createIcon(document.querySelector('input')!, host);
        expect(root.querySelector('slot')!.nextElementSibling!.localName).toBe(TAG);
        expect(host.childElementCount).toBe(1);
        /** The component can add a button there */
        expect(observed()).toEqual(expect.arrayContaining([root.querySelector('div'), host]));
    });

    test('should inject next to the input when its box does not render other children', () => {
        document.body.innerHTML = '<x-field><p slot="input"><input /></p></x-field>';
        const host = document.querySelector<HTMLElement>('x-field')!;
        attach(host, '<slot name="input"></slot>');
        createIcon(document.querySelector('input')!, host);
        expect(document.querySelector('input')!.nextElementSibling!.localName).toBe(TAG);
        expect(host.childElementCount).toBe(1);
    });

    /** `nextSibling` of the input does not change when the icon is next to a slot */
    test('should inject next to the slot when another input follows', () => {
        document.body.innerHTML = '<x-field><input slot="a" /><input slot="b" /></x-field>';
        const root = attach(document.querySelector('x-field')!, '<slot name="a"></slot><slot name="b"></slot>');
        createIcon(document.querySelector('input')!);
        expect(root.querySelector('slot')!.nextElementSibling!.localName).toBe(TAG);
    });

    test('should not inject right after an input followed by another one', () => {
        document.body.innerHTML = '<div><input /><input /></div>';
        createIcon(document.querySelector('input')!);
        expect(document.querySelector('div')!.lastElementChild!.localName).toBe(TAG);
    });

    /** eg: an error message next to the input can move it */
    test('should observe the root of the input when its box is the host', () => {
        document.body.innerHTML = '<x-field></x-field>';
        const host = document.querySelector<HTMLElement>('x-field')!;
        const root = attach(host, '<div><input /></div><slot></slot>');
        createIcon(root.querySelector('input')!, host);
        expect(observed()).toContain(root.querySelector('div'));
    });
});
