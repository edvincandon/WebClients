import { getClosestFocusTrap } from './inline.registry';

describe('getClosestFocusTrap', () => {
    const trap = () => document.querySelector('[data-focus-trap]');

    test('should find traps around the root of the target', () => {
        document.body.innerHTML = '<div data-focus-trap><x-field></x-field></div>';
        const root = document.querySelector('x-field')!.attachShadow({ mode: 'open' });
        root.innerHTML = '<input />';
        expect(getClosestFocusTrap(root.querySelector('input'))).toBe(trap());
    });

    test('should only return a host for its own children', () => {
        document.body.innerHTML = '<x-dialog data-focus-trap><input /><x-field></x-field></x-dialog>';
        const field = document.querySelector('x-field')!.attachShadow({ mode: 'open' });
        field.innerHTML = '<input />';
        const root = trap()!.attachShadow({ mode: 'open' });
        root.innerHTML = '<input /><slot></slot>';
        expect(getClosestFocusTrap(document.querySelector('input'))).toBe(trap());
        expect(getClosestFocusTrap(field.querySelector('input'))).toBe(trap());
        expect(getClosestFocusTrap(root.querySelector('input'))).toBe(null);
    });

    test('should not return a host with only named slots', () => {
        document.body.innerHTML = '<x-dialog data-focus-trap><input slot="content" /></x-dialog>';
        trap()!.attachShadow({ mode: 'open' }).innerHTML = '<slot name="content"></slot>';
        expect(getClosestFocusTrap(document.querySelector('input'))).toBe(null);
    });
});
