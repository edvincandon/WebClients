import { TopLayerManager, hidePopover, showPopover } from '@proton/pass/utils/dom/popover';

import { createPopoverController } from './inline.popover';
import type { InlineRegistry } from './inline.registry';

vi.mock('@proton/pass/utils/dom/popover', () => ({
    POPOVER_SUPPORTED: true,
    TopLayerManager: { arm: vi.fn(), disarm: vi.fn(), isGuarding: vi.fn() },
    hidePopover: vi.fn(),
    showPopover: vi.fn(),
}));

describe('`open`', () => {
    const customElement = document.createElement('div');
    const { open } = createPopoverController({ root: { customElement } } as unknown as InlineRegistry);

    beforeEach(() => vi.clearAllMocks());

    test('should go on top, even if the page opened it before', () => {
        vi.mocked(TopLayerManager.isGuarding).mockReturnValueOnce(false);
        open();
        expect(hidePopover).toHaveBeenCalledBefore(vi.mocked(showPopover));
        expect(showPopover).toHaveBeenCalledBefore(vi.mocked(TopLayerManager.arm));
    });

    /** Overlays seen since the first one opened would be forgotten */
    test('should not arm again when the other app opens', () => {
        vi.mocked(TopLayerManager.isGuarding).mockReturnValueOnce(true);
        open();
        expect(showPopover).not.toHaveBeenCalled();
        expect(TopLayerManager.arm).not.toHaveBeenCalled();
    });
});

describe('`isBehindSiblingApp`', () => {
    const setup = (toast: { bottom: number; visible: boolean }) => {
        const customElement = document.createElement('div');
        const shadowRoot = customElement.attachShadow({ mode: 'closed' });
        shadowRoot.innerHTML = `<iframe class="visible"></iframe><iframe class="${toast.visible ? 'visible' : ''}"></iframe>`;
        const [dropdown, sibling] = Array.from(shadowRoot.querySelectorAll('iframe'));

        const mockRect = (el: Element, top: number, bottom: number) =>
            vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, top, bottom } as DOMRect);

        mockRect(dropdown, 100, 200);
        mockRect(sibling, 0, toast.bottom);

        const popover = createPopoverController({ root: { customElement, shadowRoot } } as unknown as InlineRegistry);
        return { popover, dropdown, sibling };
    };

    test.each([
        { name: 'overlapping', bottom: 120, visible: true, expected: true },
        { name: 'only its shadow overlapping', bottom: 84, visible: true, expected: true },
        { name: 'too far', bottom: 83, visible: true, expected: false },
        { name: 'closed', bottom: 120, visible: false, expected: false },
    ])('sibling $name: $expected', ({ bottom, visible, expected }) => {
        const { popover, dropdown } = setup({ bottom, visible });
        expect(popover.isBehindSiblingApp(dropdown)).toBe(expected);
    });

    test('should be false for the one on top', () => {
        const { popover, sibling } = setup({ bottom: 120, visible: true });
        expect(popover.isBehindSiblingApp(sibling)).toBe(false);
    });
});
