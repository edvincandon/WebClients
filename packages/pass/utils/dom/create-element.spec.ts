import { isOwnHost } from '@protontech/autofill/utils/shadow/hosts';

import { createCustomElement } from './create-element';

describe('createCustomElement', () => {
    beforeAll(() => vi.stubGlobal('E2E_TESTS', false));
    afterAll(() => vi.unstubAllGlobals());

    test('should let detection tell our elements from the ones of the page', () => {
        const { customElement } = createCustomElement({ type: 'protonpass-test' });
        expect(isOwnHost(customElement)).toBe(true);
        expect(isOwnHost(document.createElement('protonpass-test'))).toBe(false);
    });
});
