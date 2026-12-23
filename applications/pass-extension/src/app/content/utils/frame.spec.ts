import { shadowRegistry } from '@protontech/autofill';

import type { FrameAttributes } from '../../../types/frames';
import { getFrameElement } from './frame';

const attributes: FrameAttributes = { src: 'https://pay.example.com/card', name: 'card' };
const iframe = '<iframe src="https://pay.example.com/card" name="card"></iframe>';

describe('getFrameElement', () => {
    beforeAll(() => {
        vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
        vi.stubGlobal('cancelIdleCallback', clearTimeout);
    });

    afterEach(() => shadowRegistry.stop());
    afterAll(() => vi.unstubAllGlobals());

    test('should find iframes of the page', () => {
        document.body.innerHTML = iframe;
        expect(getFrameElement(1, attributes)).toBe(document.querySelector('iframe'));
    });

    test('should find iframes in shadow roots', () => {
        document.body.innerHTML = '<x-checkout></x-checkout>';
        const root = document.querySelector('x-checkout')!.attachShadow({ mode: 'open' });
        root.innerHTML = iframe;
        shadowRegistry.start(() => {});
        expect(getFrameElement(1, attributes)).toBe(root.querySelector('iframe'));
    });
});
