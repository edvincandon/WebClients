import { getAncestorHosts } from '@protontech/autofill';

import type { FieldHandle } from '../../form/field';
import { onBackdropClick } from './dropdown.utils';

describe('onBackdropClick', () => {
    const effect = vi.fn();
    let handler: ReturnType<typeof onBackdropClick>;

    const query = <T extends Element>(selector: string, scope: ParentNode = document) =>
        scope.querySelector<T>(selector)!;

    const attach = (host: Element, mode: ShadowRootMode, html: string) => {
        const root = host.attachShadow({ mode });
        root.innerHTML = html;
        return root;
    };

    const listen = (element: Element, icon?: Element) => {
        handler = onBackdropClick(() => ({ element, icon: { element: icon } }) as unknown as FieldHandle, effect);
        window.addEventListener('mousedown', handler);
    };

    const click = (target: Element) => {
        effect.mockClear();
        const event = new Event('mousedown', { bubbles: true, composed: true });
        /** Browsers retarget events to the outermost host, happy-dom does not */
        Object.defineProperty(event, 'target', { value: getAncestorHosts(target).pop() ?? target });
        target.dispatchEvent(event);
        return effect.mock.calls.length > 0;
    };

    beforeEach(() => (document.body.innerHTML = '<main></main><x-field><input slot="input" /></x-field>'));
    afterEach(() => window.removeEventListener('mousedown', handler));

    test('should ignore clicks on the field', () => {
        listen(query('input'));
        expect(click(query('input'))).toBe(false);
        expect(click(query('main'))).toBe(true);
    });

    /** Slotted inputs: the icon is in the root of the component, the field is not */
    test('should ignore clicks coming from the host of the icon, when in a closed root', () => {
        const host = query('x-field');
        listen(query('input'), query('i', attach(host, 'closed', '<i></i>')));
        expect(click(host)).toBe(false);
        expect(click(query('main'))).toBe(true);
    });

    test('should not ignore clicks elsewhere in the open root of the field', () => {
        const root = attach(query('main'), 'open', '<input /><p></p>');
        listen(query('input', root));
        expect(click(query('input', root))).toBe(false);
        expect(click(query('p', root))).toBe(true);
    });
});
