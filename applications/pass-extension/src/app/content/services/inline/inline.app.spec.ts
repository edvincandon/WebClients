import type { OcclusionDetector } from '@proton/pass/utils/dom/popover';

import { CSContext } from '../../context/context';
import { createInlineApp } from './inline.app';
import { InlinePortMessageType } from './inline.messages';
import type { PopoverController } from './inline.popover';

const { detector, ensureTopLevel } = vi.hoisted(() => ({
    detector: { observe: vi.fn(), disconnect: vi.fn(), isUncovered: vi.fn(() => true) } satisfies OcclusionDetector,
    ensureTopLevel: vi.fn(() => true),
}));

vi.mock('@proton/pass/utils/dom/popover', () => ({
    TopLayerManager: { ensureTopLevel },
    createOcclusionDetector: () => detector,
}));

const ID = 'dropdown';

describe('createInlineApp', () => {
    const setup = async () => {
        const customElement = document.createElement('div');
        const shadowRoot = customElement.attachShadow({ mode: 'closed' });

        const popover = {
            root: { customElement, shadowRoot },
            open: vi.fn(),
            close: vi.fn(),
        } as unknown as PopoverController;
        const dimensions = () => ({ width: 250, height: 100 });
        const app = createInlineApp<any>({ animation: 'fadein', id: ID, popover, src: 'about:blank', dimensions });

        let receive: (message: unknown) => void;
        const port: any = {
            name: 'port',
            disconnect: vi.fn(),
            postMessage: vi.fn(),
            onDisconnect: { addListener: vi.fn() },
            onMessage: { addListener: (fn: typeof receive) => (receive = fn), removeListener: vi.fn() },
        };

        app.init(port, () => ({}) as any);
        const send = (type: InlinePortMessageType, payload = {}) => receive({ type, sender: ID, payload });
        send(InlinePortMessageType.IFRAME_CONNECTED, { framePort: 'frame' });

        const onAction = vi.fn();
        app.registerMessageHandler(InlinePortMessageType.AUTOFILL_ACTION, onAction, { userAction: true });

        return { app, onAction, onClick: () => send(InlinePortMessageType.AUTOFILL_ACTION) };
    };

    beforeEach(() => {
        vi.clearAllMocks();
        CSContext.set({ getState: () => ({ stale: false }) } as any);
    });

    afterEach(() => CSContext.clear());

    test('looks for overlays from opening to closing', async () => {
        const { app } = await setup();
        expect(detector.observe).not.toHaveBeenCalled();
        await app.open({ action: 'test' });
        expect(detector.observe).toHaveBeenCalledTimes(1);

        app.close();
        expect(detector.disconnect).toHaveBeenCalledTimes(1);
    });

    test.each([
        { uncovered: true, topLevel: true, trusted: true },
        { uncovered: false, topLevel: true, trusted: false },
        { uncovered: true, topLevel: false, trusted: false },
    ])(
        'user action with uncovered=$uncovered, topLevel=$topLevel: trusted=$trusted',
        async ({ uncovered, topLevel, trusted }) => {
            detector.isUncovered.mockReturnValueOnce(uncovered);
            ensureTopLevel.mockReturnValueOnce(topLevel);
            const { onAction, onClick } = await setup();
            onClick();
            expect(onAction).toHaveBeenCalledTimes(trusted ? 1 : 0);
        }
    );
});
