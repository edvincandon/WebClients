import { shadowRegistry } from '@protontech/autofill/utils/shadow';

import { wait } from '@proton/shared/lib/helpers/promise';

import { TopLayerManager, createOcclusionGuard, getActiveModal, safeMatch, safeQuery } from './popover';

describe('TopLayerManager', () => {
    /** Neither selector is supported by the test environment */
    const setOpen = (el: HTMLElement, open: boolean) =>
        vi
            .spyOn(el, 'matches')
            .mockImplementation((s: string) => open && el.isConnected && (s === ':popover-open' || s === ':modal'));

    const createToggle = ({ trusted }: { trusted: boolean }) =>
        Object.defineProperty(new Event('toggle'), 'isTrusted', { value: trusted });

    const mockOpenElements = (tree: Document | ShadowRoot, els: HTMLElement[]) =>
        vi.spyOn(tree, 'querySelectorAll').mockReturnValue(els as unknown as NodeListOf<Element>);

    const toggleEl = async (el: HTMLElement, open: boolean) => {
        setOpen(el, open);
        el.dispatchEvent(createToggle({ trusted: true }));
        await wait(0);
    };

    const createPopoverEl = () => {
        const el = document.createElement('div');
        el.setAttribute('popover', 'manual');
        document.body.appendChild(el);
        return el;
    };

    beforeEach(() => TopLayerManager.connect());

    afterEach(async () => {
        TopLayerManager.disarm();
        document.body.innerHTML = '';
        await wait(0);
        TopLayerManager.disconnect();
        vi.restoreAllMocks();
    });

    test('reflects current top-layer ordering', async () => {
        const guard = createPopoverEl();
        const overlay = createPopoverEl();
        /** 1. Guard is topmost → trusted */
        await toggleEl(guard, true);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
        /** 2. Overlay enters above guard → untrusted */
        await toggleEl(overlay, true);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('rejects a top-most guard visually suppressed by page CSS', async () => {
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);

        /** Guard is top-most, but page CSS has made it near-invisible */
        guard.style.opacity = '0.004';
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

        guard.style.opacity = '1';
        guard.style.visibility = 'hidden';
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

        guard.style.visibility = 'visible';
        guard.style.mixBlendMode = 'difference';
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

        guard.style.mixBlendMode = 'normal';
        guard.style.filter = 'opacity(0)';
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

        /** Restored to fully visible → trusted again */
        guard.style.filter = 'none';
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('rejects a guard whose `popover` attribute was removed by the page', async () => {
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
        guard.removeAttribute('popover');
        await toggleEl(guard, false);
        expect(TopLayerManager.elements).not.toContain(guard);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('rejects a guard no longer in the top-layer even if still tracked', async () => {
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        setOpen(guard, false);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('foreign element cycling above guard poisons within the window', async () => {
        const now = vi.spyOn(performance, 'now');
        let time = 1000;
        now.mockImplementation(() => time);
        /** 1. Open guarded popover */
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        /** 2. Overlay enters then cycles out (timing attack) */
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        await toggleEl(overlay, false);
        /** 3. Within poison window → still untrusted */
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
        /** 4. Past poison window → trusted again */
        time = 1151;
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('rejects right after an overlay above the guard is hidden or removed', async () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        const overlays = [createPopoverEl(), createPopoverEl()];
        for (const overlay of overlays) await toggleEl(overlay, true);

        now.mockReturnValue(2000);
        await toggleEl(overlays[0], false);
        overlays[1].remove();
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
        now.mockReturnValue(3000);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('accepts long after an overlay above the guard was removed', async () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        overlay.remove();
        await wait(0);
        now.mockReturnValue(2000);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    /** Fullscreen, or modals opened while disconnected */
    test('accepts when above a modal we got no `toggle` event for', async () => {
        const modal = document.body.appendChild(document.createElement('dialog'));
        setOpen(modal, true);
        mockOpenElements(document, [modal]);
        const guard = createPopoverEl();
        TopLayerManager.arm(guard);
        await toggleEl(guard, true);
        expect(TopLayerManager.elements).toEqual([modal, guard]);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('rejects an overlay we got no `toggle` event for', async () => {
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        const overlay = createPopoverEl();
        setOpen(overlay, true);
        mockOpenElements(document, [guard, overlay]);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('ignores events dispatched by the page', async () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        await toggleEl(createPopoverEl(), true);
        guard.dispatchEvent(createToggle({ trusted: false }));
        now.mockReturnValue(2000);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('accepts when a popover opened before the guard is hidden', async () => {
        const other = createPopoverEl();
        await toggleEl(other, true);
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        await toggleEl(other, false);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('rejects when a popover opened before the guard is hidden & shown again', async () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);

        /** In one go: there is a single event */
        await toggleEl(overlay, true);
        now.mockReturnValue(2000);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test('rejects right after an overlay is hidden, even if the page stops the `toggle` event of the guard', async () => {
        const guard = createPopoverEl();
        setOpen(guard, true);
        TopLayerManager.arm(guard);
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        await toggleEl(overlay, false);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
    });

    test("guard's own toggle does not poison", async () => {
        const guard = createPopoverEl();
        /** 1. Arm before guard's toggle fires (fires before it's in the set) */
        TopLayerManager.arm(guard);
        await toggleEl(guard, true);
        /** 2. No self-contamination → trusted */
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('`arm` resets prior contamination', async () => {
        vi.spyOn(performance, 'now').mockImplementation(() => 1000);
        /** 1. Poison the guard */
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        await toggleEl(overlay, false);
        /** 2. Re-arm clears poisonedAt → trusted */
        TopLayerManager.arm(guard);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    test('`disarm` stops foreign elements from poisoning', async () => {
        vi.spyOn(performance, 'now').mockImplementation(() => 1000);
        /** 1. Arm then immediately disarm */
        const guard = createPopoverEl();
        await toggleEl(guard, true);
        TopLayerManager.arm(guard);
        TopLayerManager.disarm();
        /** 2. Overlay cycles — no guard set, no poisoning → trusted */
        const overlay = createPopoverEl();
        await toggleEl(overlay, true);
        await toggleEl(overlay, false);
        expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
    });

    describe('Shadow roots', () => {
        const roots = new Set<ShadowRoot>();
        const subscribers = new Set<(root: ShadowRoot) => void>();

        const createShadowPopoverEl = (open = false) => {
            const host = document.body.appendChild(document.createElement('x-overlay'));
            const root = host.attachShadow({ mode: 'closed' });
            root.innerHTML = '<div popover="manual"></div>';
            const el = root.querySelector('div')!;

            if (open) {
                setOpen(el, true);
                mockOpenElements(root, [el]);
            }

            roots.add(root);
            subscribers.forEach((notify) => notify(root));
            return el;
        };

        const openGuard = async (guard = createPopoverEl()) => {
            TopLayerManager.arm(guard);
            await toggleEl(guard, true);
            return guard;
        };

        beforeEach(() => {
            roots.clear();
            vi.spyOn(shadowRegistry, 'roots', 'get').mockReturnValue(roots);
            vi.spyOn(shadowRegistry, 'subscribe').mockImplementation((fn) => {
                subscribers.add(fn);
                return () => subscribers.delete(fn);
            });
        });

        /** We cannot tell which one was opened first: refuse once, the dropdown closes after any click */
        test('accepts again once reopened, after finding a popover late', async () => {
            const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
            const guard = await openGuard();
            createShadowPopoverEl(true);
            now.mockReturnValue(2000);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

            await toggleEl(guard, false);
            TopLayerManager.disarm();
            await openGuard(guard);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
        });

        test('rejects while covered from a root, and right after', async () => {
            const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
            const overlay = createShadowPopoverEl();
            const guard = await openGuard();
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);

            await toggleEl(overlay, true);
            now.mockReturnValue(2000);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
            await toggleEl(overlay, false);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
            now.mockReturnValue(3000);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
        });

        test('accepts when opened after everything else, including from a root', async () => {
            const other = createShadowPopoverEl(true);
            const guard = await openGuard(createShadowPopoverEl());
            expect(TopLayerManager.elements).toEqual([other, guard]);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);
        });

        test('rejects when covered from a new root, unless nothing is open in there', async () => {
            const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
            const guard = await openGuard();
            createShadowPopoverEl();
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(true);

            const overlay = createShadowPopoverEl(true);
            now.mockReturnValue(2000);
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);

            (overlay.getRootNode() as ShadowRoot).host.remove();
            expect(TopLayerManager.ensureTopLevel(guard)).toBe(false);
        });

        test('stops observing roots once closed or disconnected', async () => {
            const overlay = createShadowPopoverEl();
            for (const stop of [TopLayerManager.disarm, TopLayerManager.disconnect]) {
                await openGuard();
                expect(subscribers.size).toBe(1);
                stop();
                expect(subscribers.size).toBe(0);
                await toggleEl(overlay, true);
                expect(TopLayerManager.elements).not.toContain(overlay);
                setOpen(overlay, false);
            }
        });
    });
});

describe('getActiveModal', () => {
    afterEach(() => vi.restoreAllMocks());

    test('should ignore elements in fullscreen', () => {
        const video = document.createElement('video');
        const dialog = document.createElement('dialog');
        [video, dialog].forEach((el) =>
            vi
                .spyOn(el, 'matches')
                .mockImplementation((s: string) => s === ':modal' || (s === 'dialog:modal' && el === dialog))
        );

        const elements = vi.spyOn(TopLayerManager, 'elements', 'get');
        elements.mockReturnValue([dialog, video]);
        expect(getActiveModal()).toBe(dialog);
        elements.mockReturnValue([video]);
        expect(getActiveModal()).toBe(null);
    });
});

describe('createOcclusionGuard', () => {
    type Report = { isIntersecting: boolean; isVisible?: boolean };

    const VISIBLE: Report = { isIntersecting: true, isVisible: true };
    const COVERED: Report = { isIntersecting: true, isVisible: false };

    let report: (...entries: Report[]) => void;

    const createGuard = () => {
        const guard = createOcclusionGuard(document.createElement('iframe'));
        guard.observe();
        return guard;
    };

    const setTime = (time: number) => vi.spyOn(performance, 'now').mockReturnValue(time);

    beforeEach(() => {
        setTime(1000);
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                constructor(callback: (entries: Report[]) => void) {
                    report = (...entries) => callback(entries);
                }
                observe = vi.fn();
                disconnect = vi.fn();
            }
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    test('is not covered until the browser reports it', () => {
        const guard = createGuard();
        expect(guard.isCovered()).toBe(false);
        report(VISIBLE);
        expect(guard.isCovered()).toBe(false);
    });

    test('is not covered when only one of our own elements is over it', () => {
        const own = vi.fn(() => true);
        const guard = createOcclusionGuard(document.createElement('iframe'), own);
        guard.observe();
        report(COVERED);
        expect(guard.isCovered()).toBe(false);

        /** Our own element closes: no delay */
        own.mockReturnValue(false);
        report(VISIBLE);
        expect(guard.isCovered()).toBe(false);
    });

    test('is covered if an overlay is still there without our own element', () => {
        const own = vi.fn(() => true);
        const guard = createOcclusionGuard(document.createElement('iframe'), own);
        guard.observe();
        report(COVERED);
        own.mockReturnValue(false);
        expect(guard.isCovered()).toBe(true);
    });

    test('is covered if an overlay was there before our own element', () => {
        const own = vi.fn(() => false);
        const guard = createOcclusionGuard(document.createElement('iframe'), own);
        guard.observe();
        report(COVERED);
        own.mockReturnValue(true);
        setTime(5000);
        expect(guard.isCovered()).toBe(true);
    });

    test('is covered while the overlay is there, and for 1s after', () => {
        const guard = createGuard();
        report(COVERED);
        setTime(5000);
        expect(guard.isCovered()).toBe(true);

        report(VISIBLE);
        setTime(5999);
        expect(guard.isCovered()).toBe(true);
        setTime(6000);
        expect(guard.isCovered()).toBe(false);
    });

    test('only uses the last report', () => {
        const guard = createGuard();
        report(COVERED, VISIBLE);
        expect(guard.isCovered()).toBe(false);
    });

    test('is not covered when out of the viewport', () => {
        const guard = createGuard();
        report({ isIntersecting: false, isVisible: false });
        expect(guard.isCovered()).toBe(false);
    });

    test('is never covered in browsers without support for `trackVisibility`', () => {
        const guard = createGuard();
        report({ isIntersecting: true });
        expect(guard.isCovered()).toBe(false);
    });

    test('is not covered anymore once disconnected', () => {
        const guard = createGuard();
        report(COVERED);
        guard.disconnect();
        expect(guard.isCovered()).toBe(false);
    });
});

describe('`safeMatch`', () => {
    let el: HTMLElement;

    beforeEach(() => {
        el = document.createElement('div');
        el.className = 'test-class';
    });

    test('should return `true` when element matches selector', () => {
        const result = safeMatch(el, '.test-class');
        expect(result).toBe(true);
    });

    test('should return `false` when element does not match selector', () => {
        const result = safeMatch(el, '.other-class');
        expect(result).toBe(false);
    });

    test('should return `false` when `matches()` throws [Firefox ESR 115 regression]', () => {
        vi.spyOn(el, 'matches').mockImplementation(() => {
            throw new Error();
        });

        const result = safeMatch(el, '.test-class');
        expect(result).toBe(false);
    });
});

describe('`safeQuery`', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div class="test-item"></div>';
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('should return array of matching elements', () => {
        const result = safeQuery('.test-item');
        expect(result).toHaveLength(1);
        expect(result[0]).toBeInstanceOf(HTMLElement);
    });

    test('should return empty array when no elements match', () => {
        const result = safeQuery('.non-existent');
        expect(result).toEqual([]);
    });

    test('should return empty array when querySelectorAll throws', () => {
        vi.spyOn(document, 'querySelectorAll').mockImplementation(() => {
            throw new Error();
        });

        const result = safeQuery('.test-item');
        expect(result).toEqual([]);
    });
});
