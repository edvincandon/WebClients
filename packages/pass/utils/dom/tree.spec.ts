import { shadowRegistry } from '@protontech/autofill/utils/shadow';

import { getClosest } from './tree';

/** Same as the API of extensions, which can read closed roots. Resolved on load */
const roots = vi.hoisted(() => {
    const roots = new WeakMap<Element, ShadowRoot>();
    vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot: (el: Element) => roots.get(el) ?? null } });
    return roots;
});

describe('getClosest', () => {
    const attach = (host: Element, html: string, mode: ShadowRootMode = 'closed') => {
        const root = host.attachShadow({ mode });
        roots.set(host, root);
        root.innerHTML = html;
        return root;
    };

    beforeEach(() => {
        vi.spyOn(shadowRegistry, 'roots', 'get').mockReturnValue(new Set([{} as ShadowRoot]));
    });

    afterEach(() => vi.restoreAllMocks());

    test('should find the dialog of a component rather than the one around it', () => {
        document.body.innerHTML = '<dialog><x-modal><input /></x-modal></dialog>';
        const root = attach(document.querySelector('x-modal')!, '<dialog><slot></slot></dialog>');
        expect(getClosest(document.querySelector('input')!, 'dialog')).toBe(root.querySelector('dialog'));
    });

    test('should use the native method without any root', () => {
        vi.spyOn(shadowRegistry, 'roots', 'get').mockReturnValue(new Set());
        document.body.innerHTML = '<main><input /></main>';
        const input = document.querySelector('input')!;
        const closest = vi.spyOn(input, 'closest');
        expect(getClosest(input, 'main')).toBe(document.querySelector('main'));
        expect(closest).toHaveBeenCalledTimes(1);
    });

    test.each<ShadowRootMode>(['open', 'closed'])('should find the dialog around a slot in %s roots', (mode) => {
        document.body.innerHTML = '<x-modal><p><input /></p></x-modal>';
        const root = attach(document.querySelector('x-modal')!, '<dialog><slot></slot></dialog>', mode);
        expect(getClosest(document.querySelector('input')!, 'dialog')).toBe(root.querySelector('dialog'));
    });

    test('should not throw on forms which override `localName`', () => {
        document.body.innerHTML = '<main><form><input /></form></main>';
        const form = document.querySelector('form')!;
        /** `<input name="localName">` does this in browsers, not in happy-dom */
        Object.defineProperty(form, 'localName', { value: form.querySelector('input') });
        expect(getClosest(form.querySelector('input')!, 'dialog')).toBe(null);
    });

    test('should go through hosts, and stop at the document', () => {
        document.body.innerHTML = '<main><x-field></x-field></main>';
        const root = document.querySelector('x-field')!.attachShadow({ mode: 'open' });
        root.innerHTML = '<input />';
        const input = root.querySelector('input')!;
        expect(getClosest(input, 'main')).toBe(document.querySelector('main'));
        expect(getClosest(input, 'dialog')).toBe(null);
    });
});
