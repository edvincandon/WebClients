import { flagAsIgnored, flagAsProcessed, isIgnored, shadowRegistry } from '@protontech/autofill';

import type { ClientObserver } from './client.observer';
import { createClientObserver } from './client.observer';

const attach = (host: Element, html: string) => {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return root;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('Client observer', () => {
    describe('Shadow roots', () => {
        let observer: ClientObserver;
        const onEvent = vi.fn();
        const onShadowRoot = { type: 'mutation', reason: 'ShadowRoot' };
        const onDomMutation = { type: 'mutation', reason: 'DomMutation' };

        beforeAll(() => {
            vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
            vi.stubGlobal('cancelIdleCallback', clearTimeout);
        });

        beforeEach(() => {
            document.body.innerHTML = '<x-app></x-app>';
            onEvent.mockClear();
            observer = createClientObserver(true);
            observer.subscribe(onEvent);
        });

        afterEach(() => observer.destroy());
        afterAll(() => vi.unstubAllGlobals());

        test('should report fields present from the start', async () => {
            attach(document.querySelector('x-app')!, '<input type="email" />');
            observer.observe();
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onShadowRoot));
        });

        test('should only report changes affecting the fields', async () => {
            const root = attach(document.querySelector('x-app')!, '<main></main><input type="email" />');
            observer.observe();
            await settle();

            flagAsProcessed(root.querySelector('input')!);
            onEvent.mockClear();

            root.querySelector('main')!.innerHTML = '<p>message</p>';
            await settle();
            expect(onEvent).not.toHaveBeenCalled();

            root.querySelector('main')!.innerHTML = '<input type="password" />';
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onDomMutation));
        });

        test('should report removed fields', async () => {
            const root = attach(document.querySelector('x-app')!, '<input type="email" /><input type="password" />');
            observer.observe();
            await settle();

            root.querySelectorAll('input').forEach(flagAsProcessed);
            onEvent.mockClear();

            root.querySelector('input')!.remove();
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onDomMutation));
        });

        /** forbrightbank.com: detection may run before the fields are known */
        test('should reset forms ignored for their lack of fields', async () => {
            document.body.innerHTML = '<form><x-input></x-input></form>';
            const form = document.querySelector('form')!;
            const input = attach(document.querySelector('x-input')!, '<input type="email" />').querySelector('input')!;
            [form, input].forEach(flagAsIgnored);

            observer.observe();
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onShadowRoot));
            expect([form, input].some(isIgnored)).toBe(false);
        });

        test('should report roots removed along with their host', async () => {
            const host = document.querySelector('x-app')!;
            attach(host, '<input type="email" />').querySelectorAll('input').forEach(flagAsProcessed);
            observer.observe();
            await settle();
            onEvent.mockClear();

            host.remove();
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onShadowRoot));
        });

        test('should report forms revealed from any parent root', async () => {
            const outer = attach(document.querySelector('x-app')!, '<section><x-form></x-form></section>');
            attach(outer.querySelector('x-form')!, '<input type="email" />');
            observer.observe();
            await settle();
            onEvent.mockClear();

            outer.querySelector('section')!.className = 'visible';
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onDomMutation));
        });

        test.each([
            ['focusin', 'FocusIn'],
            ['transitionend', 'TransitionEnd'],
        ])('should handle `%s` events in shadow roots', async (type, reason) => {
            const root = attach(document.querySelector('x-app')!, '<form><input type="email" /></form>');
            observer.observe();
            await settle();
            onEvent.mockClear();

            const target = root.querySelector(type === 'focusin' ? 'input' : 'form')!;
            target.dispatchEvent(new Event(type, { bubbles: true }));
            await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: 'mutation', reason }));
        });

        test('should stop tracking roots when destroyed', async () => {
            attach(document.querySelector('x-app')!, '<input type="email" />');
            observer.observe();
            await settle();
            observer.destroy();
            expect(shadowRegistry.roots.size).toBe(0);
        });
    });
});
