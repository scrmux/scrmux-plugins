import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test, { afterEach } from 'node:test';
import {
    KEYCODES,
    REPEATABLE_KEYCODES,
    REPEAT_DELAY_MS,
    REPEAT_INTERVAL_MS,
    SWIPE_THRESHOLD_PX,
    TOOLBAR_GAP_PX,
    clampNumber,
    clampPosition,
    computeInitialPosition,
    detectSwipeDirection,
    isEditableTarget,
    resolveKeyboardShortcut,
    sanitizePosition,
} from '../plugins/android-tv-remote/constants.js';
import { createTranslator, normalizeLang } from '../plugins/android-tv-remote/i18n.js';

const INPUT_ACTION = { DOWN: 0, UP: 1, MOVE: 2, CANCEL: 3, HOVER: 4 };

// Minimal DOM harness so controller tests run in pure Node 20+ without extra packages.
function installDomStub() {
    const saved = {
        document: globalThis.document,
        window: globalThis.window,
        Element: globalThis.Element,
        navigator: globalThis.navigator,
        getComputedStyle: globalThis.getComputedStyle,
    };

    class FakeClassList {
        constructor() { this.set = new Set(); }
        add(...names) { names.forEach((n) => this.set.add(n)); }
        remove(...names) { names.forEach((n) => this.set.delete(n)); }
        contains(name) { return this.set.has(name); }
        toggle(name, force) {
            const on = force === undefined ? !this.set.has(name) : Boolean(force);
            if (on) this.set.add(name);
            else this.set.delete(name);
            return on;
        }
    }

    class FakeEventTarget {
        constructor() { this._listeners = new Map(); }
        addEventListener(type, handler, opts) {
            const signal = typeof opts === 'object' ? opts?.signal : undefined;
            if (signal?.aborted) return;
            if (!this._listeners.has(type)) this._listeners.set(type, []);
            const list = this._listeners.get(type);
            list.push(handler);
            if (signal) {
                signal.addEventListener('abort', () => {
                    const idx = list.indexOf(handler);
                    if (idx !== -1) list.splice(idx, 1);
                }, { once: true });
            }
        }
        dispatch(type, event = {}) {
            const ev = {
                type,
                defaultPrevented: false,
                propagationStopped: false,
                preventDefault() { this.defaultPrevented = true; },
                stopPropagation() { this.propagationStopped = true; },
                target: this,
                ...event,
            };
            const list = [...(this._listeners.get(type) || [])];
            for (const fn of list) fn(ev);
            return ev;
        }
        listenerCount(type) {
            return (this._listeners.get(type) || []).length;
        }
    }

    class FakeElement extends FakeEventTarget {
        constructor(tagName) {
            super();
            this.tagName = String(tagName).toUpperCase();
            this.classList = new FakeClassList();
            this.attrs = new Map();
            this.dataset = {};
            this.children = [];
            this.parentNode = null;
            this.textContent = '';
            this.title = '';
            this.hidden = false;
            this.type = '';
            this.offsetWidth = 228;
            this.offsetHeight = 390;
            this.captured = new Set();
            const vars = new Map();
            this.style = {
                setProperty(k, v) { vars.set(k, v); },
                getPropertyValue(k) { return vars.get(k) || ''; },
            };
        }
        set className(val) {
            this.classList = new FakeClassList();
            for (const part of String(val || '').split(/\s+/).filter(Boolean)) {
                this.classList.add(part);
            }
        }
        get className() {
            return Array.from(this.classList.set).join(' ');
        }
        setAttribute(k, v) { this.attrs.set(k, String(v)); }
        getAttribute(k) { return this.attrs.get(k) ?? null; }
        appendChild(child) {
            if (child.parentNode) child.remove();
            child.parentNode = this;
            this.children.push(child);
            return child;
        }
        append(...nodes) { for (const n of nodes) this.appendChild(n); }
        replaceChildren(...nodes) {
            for (const c of this.children) c.parentNode = null;
            this.children = [];
            this.append(...nodes);
        }
        remove() {
            if (!this.parentNode) return;
            this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
            this.parentNode = null;
        }
        contains(node) {
            if (node === this) return true;
            return this.children.some((c) => c.contains(node));
        }
        closest(selector) {
            if (selector === 'button' && this.tagName === 'BUTTON') return this;
            return this.parentNode?.closest?.(selector) || null;
        }
        getBoundingClientRect() {
            return { left: 100, top: 100, width: this.offsetWidth, height: this.offsetHeight };
        }
        setPointerCapture(id) { this.captured.add(id); }
        releasePointerCapture(id) { this.captured.delete(id); }
        hasPointerCapture(id) { return this.captured.has(id); }
        queryAll(pred, out = []) {
            if (pred(this)) out.push(this);
            for (const c of this.children) c.queryAll(pred, out);
            return out;
        }
    }

    const fakeWindow = new FakeEventTarget();
    fakeWindow.innerWidth = 1024;
    fakeWindow.innerHeight = 768;

    const fakeDocument = new FakeEventTarget();
    fakeDocument.hidden = false;
    fakeDocument.createElement = (tag) => new FakeElement(tag);
    fakeDocument.createElementNS = (_ns, tag) => new FakeElement(tag);
    fakeDocument.querySelector = () => null;

    const vibrateCalls = [];
    const fakeNavigator = {
        language: 'en-US',
        vibrate: (ms) => { vibrateCalls.push(ms); return true; },
    };

    globalThis.Element = FakeElement;
    globalThis.window = fakeWindow;
    globalThis.document = fakeDocument;
    Object.defineProperty(globalThis, 'navigator', {
        value: fakeNavigator,
        configurable: true,
        writable: true,
    });
    globalThis.getComputedStyle = () => ({
        paddingTop: '12px',
        paddingRight: '8px',
        paddingBottom: '20px',
        paddingLeft: '4px',
    });

    const restore = () => {
        globalThis.document = saved.document;
        globalThis.window = saved.window;
        globalThis.Element = saved.Element;
        Object.defineProperty(globalThis, 'navigator', {
            value: saved.navigator,
            configurable: true,
            writable: true,
        });
        globalThis.getComputedStyle = saved.getComputedStyle;
    };

    return { fakeWindow, fakeDocument, fakeNavigator, FakeElement, vibrateCalls, restore };
}

async function loadBundledPlugin() {
    const bundle = await readFile(new URL('../dist/plugins/android-tv-remote/index.js', import.meta.url), 'utf8');
    const sdk = `
        export const definePlugin = (definition) => definition;
        export const INPUT_ACTION = { DOWN: 0, UP: 1, MOVE: 2, CANCEL: 3, HOVER: 4 };
    `;
    const sdkUrl = `data:text/javascript,${encodeURIComponent(sdk)}`;
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(
        bundle.replaceAll('"@scrmux/sdk"', JSON.stringify(sdkUrl))
    ).toString('base64')}`;
    const { default: plugin } = await import(moduleUrl);
    return { plugin, bundle };
}

function createMockCtx(dom, options = {}) {
    const events = [];
    const toasts = [];
    const storageMap = new Map(Object.entries(options.initialStorage || {}));
    const storageListeners = new Set();
    const cleanups = [];
    const controller = new AbortController();
    const overlay = new dom.FakeElement('div');
    const toggleBtn = new dom.FakeElement('button');

    const storage = options.throwingStorage
        ? {
            get() { throw new Error('storage blocked'); },
            set() { throw new Error('storage blocked'); },
            onChange() { throw new Error('storage blocked'); },
        }
        : {
            get: (key, fallback) => (storageMap.has(key) ? storageMap.get(key) : fallback),
            set: (key, value) => { storageMap.set(key, value); },
            onChange: (fn) => {
                storageListeners.add(fn);
                return () => storageListeners.delete(fn);
            },
        };

    const ctx = {
        pluginId: 'community.android-tv-remote',
        signal: controller.signal,
        onCleanup(fn) { cleanups.push(fn); },
        net: {
            sendKeyboard(action, keyCode, repeat, modifiers) {
                events.push({ action, keyCode, repeat, modifiers });
            },
        },
        ui: {
            injectStyle(css) { ctx.injectedCss = css; return new dom.FakeElement('style'); },
            createOverlay(cls) { overlay.className = cls; return overlay; },
            addButton({ id, onClick }) {
                toggleBtn.id = id;
                toggleBtn.onClick = onClick;
                return toggleBtn;
            },
            toast(msg) { toasts.push(msg); },
        },
        storage,
        i18n: {
            getLang: () => options.lang || 'en',
            t: (_k, fallback) => fallback || '',
        },
    };

    const emitStorage = (key, newValue) => {
        if (key === null) storageMap.clear();
        else storageMap.set(key, newValue);
        for (const fn of storageListeners) fn({ key, newValue });
    };

    const teardown = () => {
        controller.abort();
        for (const fn of cleanups) fn();
    };

    return { ctx, overlay, toggleBtn, events, toasts, storageMap, emitStorage, teardown };
}

let activeTimers = null;
afterEach(() => {
    if (activeTimers) {
        activeTimers.reset();
        activeTimers = null;
    }
});

test('manifest.json and dist/registry.json meet upstream contract', async () => {
    const manifest = JSON.parse(await readFile(new URL('../plugins/android-tv-remote/manifest.json', import.meta.url), 'utf8'));
    const registry = JSON.parse(await readFile(new URL('../dist/registry.json', import.meta.url), 'utf8'));
    const bundle = await readFile(new URL('../dist/plugins/android-tv-remote/index.js', import.meta.url), 'utf8');

    assert.equal(manifest.id, 'community.android-tv-remote');
    assert.ok(!manifest.id.startsWith('scrmux.builtin.'));
    assert.equal(manifest.category, 'input');
    assert.equal(manifest.entry, './index.js');
    assert.deepEqual(manifest.permissions, ['input', 'ui', 'storage']);
    assert.deepEqual(manifest.match.platforms, ['android']);
    assert.deepEqual(manifest.match.abilities, ['can_input']);
    assert.equal(manifest.match.requiredPermissionMask, 2);
    assert.ok(manifest.iconPath.length > 10);
    assert.equal(manifest.toolbarButtons.length, 1);
    assert.equal(manifest.toolbarButtons[0].toggle, true);

    const settingKeys = manifest.settings.map((s) => s.key);
    for (const expected of ['scale', 'opacity', 'haptics', 'keyboardShortcuts', 'extraKeys', 'numpad', 'touchpadHoldRepeat']) {
        assert.ok(settingKeys.includes(expected), `Missing setting: ${expected}`);
    }

    // Every numeric setting default must satisfy HTML5 min/max/step validation.
    for (const setting of manifest.settings) {
        if (setting.type !== 'number') continue;
        assert.ok(
            setting.default >= setting.min && setting.default <= setting.max,
            `Setting "${setting.key}" default ${setting.default} out of [${setting.min}, ${setting.max}]`
        );
        if (setting.step !== undefined) {
            const steps = (setting.default - setting.min) / setting.step;
            assert.ok(
                Math.abs(steps - Math.round(steps)) < 1e-9,
                `Setting "${setting.key}" default ${setting.default} is not aligned with min ${setting.min} + n * step ${setting.step} (steps=${steps})`
            );
        }
    }

    const entry = registry.plugins.find((p) => p.id === manifest.id);
    assert.ok(entry, 'Plugin missing from dist/registry.json');
    assert.equal(entry.entryUrl, './plugins/android-tv-remote/index.js');
    assert.equal(entry.integrity, `sha384-${createHash('sha384').update(bundle).digest('base64')}`);
    assert.equal(entry.settings.length, manifest.settings.length);
});

test('constants helpers: swipe detection, clamping, sanitization, keyboard guards, i18n', () => {
    assert.equal(detectSwipeDirection(0, 0), null);
    assert.equal(detectSwipeDirection(SWIPE_THRESHOLD_PX - 1, 5), null);
    assert.equal(detectSwipeDirection(SWIPE_THRESHOLD_PX, 4), 'right');
    assert.equal(detectSwipeDirection(-30, 10), 'left');
    assert.equal(detectSwipeDirection(8, 28), 'down');
    assert.equal(detectSwipeDirection(-5, -25), 'up');

    assert.equal(clampNumber('bad', 0.7, 1.5, 1), 1);
    assert.equal(clampNumber(0.2, 0.7, 1.5, 1), 0.7);
    assert.equal(clampNumber(2.0, 0.7, 1.5, 1), 1.5);
    assert.deepEqual(sanitizePosition({ x: 12.4, y: 88.6 }), { x: 12, y: 89 });
    assert.equal(sanitizePosition({ x: NaN, y: 10 }), null);

    assert.deepEqual(
        clampPosition({
            x: -50,
            y: 900,
            panelWidth: 200,
            panelHeight: 300,
            viewportWidth: 800,
            viewportHeight: 600,
            margin: 10,
            safeArea: { top: 20, right: 15, bottom: 30, left: 12 },
        }),
        { x: 12, y: 270 }
    );

    assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableTarget({ isContentEditable: true }), true);
    assert.equal(isEditableTarget({ getAttribute: (k) => (k === 'contenteditable' ? 'true' : null) }), true);
    assert.equal(isEditableTarget({ closest: () => ({}) }), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' }), false);

    assert.equal(resolveKeyboardShortcut({ key: 'ArrowUp', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.UP);
    assert.equal(resolveKeyboardShortcut({ key: 'ArrowDown', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'INPUT' } }), null);
    assert.equal(resolveKeyboardShortcut({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'TEXTAREA' } }), null);
    assert.equal(resolveKeyboardShortcut({ key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.BACK);
    assert.equal(resolveKeyboardShortcut({ key: 'Backspace', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.BACK);
    assert.equal(resolveKeyboardShortcut({ key: ' ', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.OK);
    assert.equal(resolveKeyboardShortcut({ key: '+', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.VOL_UP);
    assert.equal(resolveKeyboardShortcut({ key: '-', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.VOL_DOWN);
    assert.equal(resolveKeyboardShortcut({ key: 'PageUp', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.CH_UP);
    assert.equal(resolveKeyboardShortcut({ key: 'PageDown', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), KEYCODES.CH_DOWN);
    assert.equal(resolveKeyboardShortcut({ key: 'ArrowLeft', ctrlKey: true, metaKey: false, altKey: false, target: { tagName: 'DIV' } }), null);

    // Physical digit keys 0-9 map to KEYCODE_0 (7) .. KEYCODE_9 (16) and respect guards
    for (let d = 0; d <= 9; d++) {
        const ch = String(d);
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'DIV' } }),
            KEYCODES.NUM_0 + d
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'INPUT' } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'TEXTAREA' } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'SELECT' } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: false, target: { isContentEditable: true } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: true, metaKey: false, altKey: false, target: { tagName: 'DIV' } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: true, altKey: false, target: { tagName: 'DIV' } }),
            null
        );
        assert.equal(
            resolveKeyboardShortcut({ key: ch, ctrlKey: false, metaKey: false, altKey: true, target: { tagName: 'DIV' } }),
            null
        );
    }

    const panelBtn = { tagName: 'BUTTON' };
    assert.equal(
        resolveKeyboardShortcut(
            { key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, target: panelBtn },
            { ignoreButtonsInside: { contains: (n) => n === panelBtn } }
        ),
        null
    );

    assert.equal(normalizeLang('es-ES'), 'es');
    assert.equal(normalizeLang('en-US'), 'en');
    assert.equal(normalizeLang('fr-FR'), 'en');
    const tEs = createTranslator({ getLang: () => 'es-MX' });
    assert.equal(tEs('title'), 'Control TV');
    assert.equal(tEs('back'), 'Atrás');
});

test('controller: defaults hidden, dispatches keys, auto-repeats, and cleans up on releaseAll', async (t) => {
    const dom = installDomStub();
    activeTimers = t.mock.timers;
    activeTimers.enable({ apis: ['setTimeout', 'setInterval'] });

    try {
        const { plugin } = await loadBundledPlugin();
        const { ctx, overlay, toggleBtn, events, storageMap, teardown } = createMockCtx(dom);
        plugin.setup(ctx);

        const panel = overlay.queryAll((el) => el.classList.contains('scrmux-tv-remote-panel'))[0];
        assert.ok(panel);
        assert.equal(panel.hidden, true, 'Overlay must default to hidden on initial install');
        assert.equal(toggleBtn.classList.contains('is-active'), false);
        assert.ok(ctx.injectedCss.includes('--scrmux-tb-bg'));

        // Open remote via toolbar button and verify persistence
        toggleBtn.onClick();
        assert.equal(panel.hidden, false);
        assert.equal(storageMap.get('visible'), true);
        assert.equal(toggleBtn.classList.contains('is-active'), true);

        // Verify all expected keycodes exist as buttons
        const keyButtons = panel.queryAll((el) => el.dataset.keycode !== undefined);
        const presentCodes = new Set(keyButtons.map((b) => Number(b.dataset.keycode)));
        for (const code of Object.values(KEYCODES)) {
            assert.ok(presentCodes.has(code), `Missing button for keycode ${code}`);
        }
        assert.ok(keyButtons.every((b) => b.type === 'button' && Boolean(b.getAttribute('aria-label'))));

        // Long-press auto-repeat on D-pad UP (19)
        const upBtn = keyButtons.find((b) => Number(b.dataset.keycode) === KEYCODES.UP);
        upBtn.dispatch('pointerdown', { pointerId: 1, button: 0, pointerType: 'touch' });
        assert.equal(events.length, 1);
        assert.deepEqual(events[0], { action: INPUT_ACTION.DOWN, keyCode: KEYCODES.UP, repeat: 0, modifiers: 0 });
        assert.deepEqual(dom.vibrateCalls, [10]);

        activeTimers.tick(REPEAT_DELAY_MS - 1);
        assert.equal(events.length, 1);
        activeTimers.tick(1);
        activeTimers.tick(REPEAT_INTERVAL_MS * 3);
        assert.equal(events.length, 4);
        assert.equal(events[1].repeat, 1);
        assert.equal(events[3].repeat, 3);

        // Release via lostpointercapture stops repeat and emits UP
        upBtn.dispatch('lostpointercapture', { pointerId: 1 });
        assert.equal(events.at(-1).action, INPUT_ACTION.UP);
        assert.equal(events.at(-1).keyCode, KEYCODES.UP);
        const afterRelease = events.length;
        activeTimers.tick(REPEAT_INTERVAL_MS * 4);
        assert.equal(events.length, afterRelease);

        // Non-repeatable button (OK 23) does not repeat
        events.length = 0;
        const okBtn = keyButtons.find((b) => Number(b.dataset.keycode) === KEYCODES.OK);
        assert.ok(!REPEATABLE_KEYCODES.has(KEYCODES.OK));
        okBtn.dispatch('pointerdown', { pointerId: 2, button: 0, pointerType: 'touch' });
        activeTimers.tick(REPEAT_DELAY_MS);
        activeTimers.tick(REPEAT_INTERVAL_MS * 3);
        assert.equal(events.length, 1);

        // Window blur triggers releaseAll
        dom.fakeWindow.dispatch('blur');
        assert.equal(events.length, 2);
        assert.deepEqual(events[1], { action: INPUT_ACTION.UP, keyCode: KEYCODES.OK, repeat: 0, modifiers: 0 });

        // Hold volume down, then hide panel -> releases cleanly
        events.length = 0;
        const volDownBtn = keyButtons.find((b) => Number(b.dataset.keycode) === KEYCODES.VOL_DOWN);
        volDownBtn.dispatch('pointerdown', { pointerId: 3, button: 0, pointerType: 'touch' });
        toggleBtn.onClick();
        assert.equal(panel.hidden, true);
        assert.equal(events.at(-1).action, INPUT_ACTION.UP);
        assert.equal(events.at(-1).keyCode, KEYCODES.VOL_DOWN);
        const countOnHide = events.length;
        activeTimers.tick(1000);
        assert.equal(events.length, countOnHide);

        // Visibility change hidden releases held keys
        toggleBtn.onClick();
        events.length = 0;
        const chUpBtn = keyButtons.find((b) => Number(b.dataset.keycode) === KEYCODES.CH_UP);
        chUpBtn.dispatch('pointerdown', { pointerId: 4, button: 0, pointerType: 'touch' });
        dom.fakeDocument.hidden = true;
        dom.fakeDocument.dispatch('visibilitychange');
        assert.equal(events.at(-1).action, INPUT_ACTION.UP);
        assert.equal(events.at(-1).keyCode, KEYCODES.CH_UP);

        // Cleanup releases held keys and removes panel
        events.length = 0;
        const ffBtn = keyButtons.find((b) => Number(b.dataset.keycode) === KEYCODES.FAST_FORWARD);
        ffBtn.dispatch('pointerdown', { pointerId: 5, button: 0, pointerType: 'touch' });
        teardown();
        assert.equal(events.at(-1).action, INPUT_ACTION.UP);
        assert.equal(events.at(-1).keyCode, KEYCODES.FAST_FORWARD);
        assert.equal(overlay.children.length, 0);
    } finally {
        dom.restore();
    }
});

test('controller: touchpad tap/swipe/hold-repeat and keyboard shortcuts + live settings', async (t) => {
    const dom = installDomStub();
    activeTimers = t.mock.timers;
    activeTimers.enable({ apis: ['setTimeout', 'setInterval'] });

    try {
        const { plugin } = await loadBundledPlugin();
        const { ctx, overlay, events, emitStorage, teardown } = createMockCtx(dom, {
            initialStorage: { visible: true, mode: 'touchpad', haptics: false },
        });
        plugin.setup(ctx);

        const panel = overlay.queryAll((el) => el.classList.contains('scrmux-tv-remote-panel'))[0];
        const touchpad = panel.queryAll((el) => el.classList.contains('scrmux-tv-remote-touchpad'))[0];
        assert.equal(panel.hidden, false);
        assert.equal(touchpad.hidden, false);

        // Single tap fires OK (23) down + up
        touchpad.dispatch('pointerdown', { pointerId: 10, button: 0, pointerType: 'touch', clientX: 50, clientY: 50 });
        touchpad.dispatch('pointerup', { pointerId: 10, clientX: 54, clientY: 52 });
        assert.equal(events[0].keyCode, KEYCODES.OK);
        assert.equal(events[0].action, INPUT_ACTION.DOWN);
        activeTimers.tick(40);
        assert.equal(events[1].keyCode, KEYCODES.OK);
        assert.equal(events[1].action, INPUT_ACTION.UP);
        assert.equal(dom.vibrateCalls.length, 0, 'Haptics disabled should not vibrate');

        // Sustained swipe right triggers hold-repeat
        events.length = 0;
        touchpad.dispatch('pointerdown', { pointerId: 11, button: 0, pointerType: 'touch', clientX: 50, clientY: 50 });
        touchpad.dispatch('pointermove', { pointerId: 11, clientX: 100, clientY: 52 });
        assert.equal(events[0].keyCode, KEYCODES.RIGHT);
        assert.equal(events[0].action, INPUT_ACTION.DOWN);
        activeTimers.tick(REPEAT_DELAY_MS);
        activeTimers.tick(REPEAT_INTERVAL_MS * 2);
        assert.equal(events.length, 3);
        touchpad.dispatch('pointerup', { pointerId: 11, clientX: 100, clientY: 52 });
        assert.equal(events.at(-1).action, INPUT_ACTION.UP);
        assert.equal(events.at(-1).keyCode, KEYCODES.RIGHT);

        // Keyboard shortcuts disabled by default -> ArrowUp ignored
        events.length = 0;
        dom.fakeWindow.dispatch('keydown', { key: 'ArrowUp', code: 'ArrowUp', target: { tagName: 'DIV' } });
        assert.equal(events.length, 0);

        // Enable keyboardShortcuts via live storage change
        emitStorage('keyboardShortcuts', true);
        emitStorage('scale', 1.25);
        emitStorage('opacity', 0.8);
        assert.equal(panel.style.getPropertyValue('--tv-scale'), '1.25');
        assert.equal(panel.style.getPropertyValue('--tv-opacity'), '0.8');

        // Editable target ignored even when shortcuts enabled
        dom.fakeWindow.dispatch('keydown', { key: 'ArrowUp', code: 'ArrowUp', target: { tagName: 'INPUT' } });
        assert.equal(events.length, 0);

        // Non-editable target dispatches keydown + keyup
        const kd = dom.fakeWindow.dispatch('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', target: { tagName: 'DIV' } });
        assert.equal(kd.defaultPrevented, true);
        assert.deepEqual(events[0], { action: INPUT_ACTION.DOWN, keyCode: KEYCODES.LEFT, repeat: 0, modifiers: 0 });
        dom.fakeWindow.dispatch('keyup', { key: 'ArrowLeft', code: 'ArrowLeft', target: { tagName: 'DIV' } });
        assert.deepEqual(events[1], { action: INPUT_ACTION.UP, keyCode: KEYCODES.LEFT, repeat: 0, modifiers: 0 });

        // Physical digit key dispatch & editable guard
        events.length = 0;
        dom.fakeWindow.dispatch('keydown', { key: '5', code: 'Digit5', target: { tagName: 'INPUT' } });
        assert.equal(events.length, 0);
        dom.fakeWindow.dispatch('keydown', { key: '5', code: 'Digit5', target: { tagName: 'DIV' } });
        dom.fakeWindow.dispatch('keyup', { key: '5', code: 'Digit5', target: { tagName: 'DIV' } });
        assert.deepEqual(events, [
            { action: INPUT_ACTION.DOWN, keyCode: KEYCODES.NUM_5, repeat: 0, modifiers: 0 },
            { action: INPUT_ACTION.UP, keyCode: KEYCODES.NUM_5, repeat: 0, modifiers: 0 },
        ]);

        // Storage reset restores defaults (hidden, dpad mode)
        emitStorage(null, undefined);
        assert.equal(panel.hidden, true);
        assert.equal(panel.dataset.mode, 'dpad');

        teardown();
    } finally {
        dom.restore();
    }
});

test('controller: handles throwing ctx.storage gracefully with in-memory fallback', async () => {
    const dom = installDomStub();
    try {
        const { plugin } = await loadBundledPlugin();
        const { ctx, overlay, toggleBtn, teardown } = createMockCtx(dom, { throwingStorage: true });
        assert.doesNotThrow(() => plugin.setup(ctx));
        const panel = overlay.queryAll((el) => el.classList.contains('scrmux-tv-remote-panel'))[0];
        assert.equal(panel.hidden, true);
        assert.doesNotThrow(() => toggleBtn.onClick());
        assert.equal(panel.hidden, false);
        assert.doesNotThrow(() => teardown());
    } finally {
        dom.restore();
    }
});

test('controller: collapsible numeric keypad (123) persists state and dispatches 0-9, DEL, ENTER', async () => {
    const dom = installDomStub();
    try {
        const { plugin } = await loadBundledPlugin();
        const { ctx, overlay, toggleBtn, events, storageMap, teardown } = createMockCtx(dom);
        plugin.setup(ctx);

        const panel = overlay.queryAll((el) => el.classList.contains('scrmux-tv-remote-panel'))[0];
        const numpadEl = panel.queryAll((el) => el.classList.contains('scrmux-tv-remote-numpad'))[0];
        const numpadToggle = panel
            .queryAll((el) => el.classList.contains('scrmux-tv-remote-extra-toggle'))
            .find((el) => el.getAttribute('aria-label')?.includes('0-9'));

        assert.ok(numpadEl && numpadToggle);
        assert.equal(numpadEl.hidden, true, 'Numpad should start collapsed');
        assert.equal(numpadToggle.getAttribute('aria-expanded'), 'false');

        toggleBtn.onClick();
        numpadToggle.dispatch('click');
        assert.equal(numpadEl.hidden, false);
        assert.equal(numpadToggle.getAttribute('aria-expanded'), 'true');
        assert.equal(storageMap.get('numpad'), true);

        const numButtons = numpadEl.queryAll((el) => el.dataset.keycode !== undefined);
        const codes = numButtons.map((b) => Number(b.dataset.keycode));
        assert.deepEqual(codes, [
            KEYCODES.NUM_1, KEYCODES.NUM_2, KEYCODES.NUM_3,
            KEYCODES.NUM_4, KEYCODES.NUM_5, KEYCODES.NUM_6,
            KEYCODES.NUM_7, KEYCODES.NUM_8, KEYCODES.NUM_9,
            KEYCODES.DEL, KEYCODES.NUM_0, KEYCODES.ENTER,
        ]);

        // Verify dispatch for digits 0-9
        for (let d = 0; d <= 9; d++) {
            const expected = KEYCODES.NUM_0 + d;
            const btn = numButtons.find((b) => Number(b.dataset.keycode) === expected);
            events.length = 0;
            btn.dispatch('pointerdown', { pointerId: 100 + d, button: 0, pointerType: 'touch' });
            btn.dispatch('pointerup', { pointerId: 100 + d });
            assert.deepEqual(events, [
                { action: INPUT_ACTION.DOWN, keyCode: expected, repeat: 0, modifiers: 0 },
                { action: INPUT_ACTION.UP, keyCode: expected, repeat: 0, modifiers: 0 },
            ]);
        }

        // Collapse again and verify persistence
        numpadToggle.dispatch('click');
        assert.equal(numpadEl.hidden, true);
        assert.equal(storageMap.get('numpad'), false);

        teardown();
    } finally {
        dom.restore();
    }
});

test('computeInitialPosition avoids floating toolbar on all anchors and clamps safely', () => {
    const base = {
        panelWidth: 228,
        panelHeight: 390,
        viewportWidth: 1024,
        viewportHeight: 768,
        margin: 10,
        gap: TOOLBAR_GAP_PX,
        safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    };

    // Missing toolbar -> falls back to bottom-right with margin+4 / margin+8
    assert.deepEqual(computeInitialPosition({ ...base, toolbar: null }), {
        x: 1024 - 228 - 14,
        y: 768 - 390 - 18,
    });

    // Zero-dimension toolbar -> falls back to bottom-right
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 960, top: 200, right: 960, bottom: 200, width: 0, height: 0 }, anchor: 'right' },
        }),
        {
            x: 1024 - 228 - 14,
            y: 768 - 390 - 18,
        }
    );

    // Right-anchored toolbar
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 960, top: 200, right: 1012, bottom: 600, width: 52, height: 400 }, anchor: 'right' },
        }),
        {
            x: 960 - 228 - TOOLBAR_GAP_PX,
            y: 768 - 390 - 18,
        }
    );

    // Left-anchored toolbar
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 12, top: 200, right: 64, bottom: 600, width: 52, height: 400 }, anchor: 'left' },
        }),
        {
            x: 64 + TOOLBAR_GAP_PX,
            y: 768 - 390 - 18,
        }
    );

    // Bottom-anchored toolbar
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 300, top: 704, right: 724, bottom: 756, width: 424, height: 52 }, anchor: 'bottom' },
        }),
        {
            x: 1024 - 228 - 14,
            y: 704 - 390 - TOOLBAR_GAP_PX,
        }
    );

    // Top-anchored toolbar
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 300, top: 12, right: 724, bottom: 64, width: 424, height: 52 }, anchor: 'top' },
        }),
        {
            x: 1024 - 228 - 14,
            y: 64 + TOOLBAR_GAP_PX,
        }
    );

    // Heuristic anchor detection (no data-anchor attribute)
    assert.deepEqual(
        computeInitialPosition({
            ...base,
            toolbar: { rect: { left: 960, top: 180, right: 1012, bottom: 580 }, anchor: null },
        }),
        {
            x: 960 - 228 - TOOLBAR_GAP_PX,
            y: 768 - 390 - 18,
        }
    );

    // Narrow mobile viewport clamping with safe-area insets
    assert.deepEqual(
        computeInitialPosition({
            panelWidth: 228,
            panelHeight: 390,
            viewportWidth: 290,
            viewportHeight: 600,
            margin: 10,
            gap: TOOLBAR_GAP_PX,
            safeArea: { top: 20, right: 12, bottom: 24, left: 16 },
            toolbar: { rect: { left: 230, top: 100, right: 282, bottom: 500, width: 52, height: 400 }, anchor: 'right' },
        }),
        {
            x: 16,
            y: 600 - 390 - 24,
        }
    );
});

test('controller: initial open avoids .toolbar-container and respects resize/custom position', async () => {
    const dom = installDomStub();
    let tbRect = { left: 960, top: 160, right: 1012, bottom: 600, width: 52, height: 440 };
    let tbAnchor = 'right';
    dom.fakeDocument.querySelector = (sel) => {
        if (sel !== '.toolbar-container') return null;
        return {
            getBoundingClientRect: () => tbRect,
            getAttribute: (attr) => (attr === 'data-anchor' ? tbAnchor : null),
        };
    };

    try {
        const { plugin } = await loadBundledPlugin();
        const { ctx, overlay, toggleBtn, emitStorage, teardown } = createMockCtx(dom);
        plugin.setup(ctx);

        const panel = overlay.queryAll((el) => el.classList.contains('scrmux-tv-remote-panel'))[0];
        toggleBtn.onClick();

        // Positioned left of right-docked toolbar (960 - 228 - 12 = 720) and above safe-area bottom (768 - 390 - 20 = 358)
        assert.equal(panel.style.transform, 'translate3d(720px, 358px, 0)');

        // Resize with updated toolbar position recalculates default placement
        tbRect = { left: 12, top: 160, right: 64, bottom: 600, width: 52, height: 440 };
        tbAnchor = 'left';
        dom.fakeWindow.dispatch('resize');
        assert.equal(panel.style.transform, 'translate3d(76px, 358px, 0)');

        // Custom user position is respected on resize
        emitStorage('position', { x: 250, y: 120 });
        assert.equal(panel.style.transform, 'translate3d(250px, 120px, 0)');
        dom.fakeWindow.dispatch('resize');
        assert.equal(panel.style.transform, 'translate3d(250px, 120px, 0)');

        // Storage reset clears custom position
        emitStorage(null, undefined);
        assert.equal(panel.hidden, true);
        toggleBtn.onClick();
        assert.equal(panel.style.transform, 'translate3d(76px, 358px, 0)');

        teardown();
    } finally {
        dom.restore();
    }
});
