import {
    flagAsIgnored,
    flagAsProcessed,
    isIgnored,
    isPrediction,
    setCachedPredictionScore,
    shadowRegistry,
} from '@protontech/autofill';

import type { ClientObserver } from './client.observer';
import { createClientObserver } from './client.observer';

const attach = (host: Element, html: string) => {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return root;
};

const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Client observer in shadow roots', () => {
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

    test('should stop observing roots removed along with their host', async () => {
        const host = document.querySelector('x-app')!;
        const root = attach(host, '<main></main><input type="email" />');
        observer.observe();
        await settle();
        host.remove();
        await settle(700); /** The registry looks for removed hosts after 500ms */
        onEvent.mockClear();

        root.querySelector('main')!.innerHTML = '<input type="password" />';
        root.querySelector('input')!.dispatchEvent(new Event('focusin', { bubbles: true }));
        await settle();
        expect(onEvent).not.toHaveBeenCalled();
    });

    /** Forms detected again keep their type & fields otherwise */
    test('should reset the prediction of a form losing a field along with its root', async () => {
        document.body.innerHTML = '<form><x-email></x-email><x-password></x-password></form>';
        attach(document.querySelector('x-email')!, '<input type="email" />');
        attach(document.querySelector('x-password')!, '<input type="password" />');
        const form = document.querySelector('form')!;
        observer.observe();
        await settle();
        setCachedPredictionScore(form, 'login', 1);
        onEvent.mockClear();

        document.querySelector('x-password')!.remove();
        await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onDomMutation));
        expect(isPrediction(form)).toBe(false);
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

    /** The host has no children outside of its root */
    test('should report a form when its host becomes visible', async () => {
        const host = document.querySelector<HTMLElement>('x-app')!;
        host.style.display = 'none';
        attach(host, '<input type="email" />');
        observer.observe();
        await settle();
        onEvent.mockClear();

        host.style.display = 'block';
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

    test('should keep observing a root when another one keeps on writing the same value', async () => {
        document.body.innerHTML = '<x-noisy></x-noisy><x-app></x-app>';
        const html = '<section style="top: 0"><input type="email" /></section>';
        const [noisy, login] = ['x-noisy', 'x-app'].map((tag) => attach(document.querySelector(tag)!, html));
        const write = (root: ShadowRoot, top: string) =>
            root.querySelector('section')!.setAttribute('style', `top: ${top}`);

        observer.observe();
        await settle();
        flagAsProcessed(noisy.querySelector('input')!);

        for (let i = 0; i < 30; i++) write(noisy, '0');
        await settle();
        write(login, '0');
        await settle();
        onEvent.mockClear();

        write(login, '1px');
        await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(onDomMutation));
    });

    test('should stop tracking roots when destroyed', async () => {
        attach(document.querySelector('x-app')!, '<input type="email" />');
        observer.observe();
        await settle();
        observer.destroy();
        expect(shadowRegistry.roots.size).toBe(0);
    });
});
