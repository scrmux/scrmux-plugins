// vkbd-controller.js
import {
    KEYBOARD_LAYOUTS,
    MOD_MASK,
    isLetterKey,
    resolveEffectiveKey,
    resolveDisplayLabel,
} from './keymap.js';

const REPEAT_DELAY_MS = 420;
const REPEAT_INTERVAL_MS = 55;
const DOUBLE_TAP_LOCK_MS = 450;
const EDGE_MARGIN = 8;

const ACTION_DOWN = 0;
const ACTION_UP = 1;

/** @type {Record<string, readonly (readonly any[])[]>} */
const LAYOUT_MAP = KEYBOARD_LAYOUTS;

/**
 * @typedef {{
 *   state: 'off' | 'latched' | 'locked',
 *   latchedAt: number,
 *   keyDef: any,
 *   heldPointers: Set<number>,
 * }} ModifierSlot
 *
 * @typedef {{
 *   keyDef: any,
 *   btn: HTMLElement,
 *   repeatTimer: ReturnType<typeof setTimeout> | null,
 *   repeatInterval: ReturnType<typeof setInterval> | null,
 *   usedAsChord: boolean,
 * }} ActivePointerEntry
 */

export class VirtualKeyboardController {
    /**
     * @param {{
     *   ctx: any,
     *   overlay: HTMLElement,
     *   templateHtml: string,
     * }} options
     */
    constructor({ ctx, overlay, templateHtml }) {
        this.ctx = ctx;
        this.overlay = overlay;
        this.abortController = new AbortController();
        this.destroyed = false;
        this.visible = false;
        /** @type {HTMLElement | null} */
        this.toggleBtn = null;

        this.settings = this.#readSettings();
        this.currentLayout = LAYOUT_MAP[this.settings.defaultLayout]
            ? this.settings.defaultLayout
            : 'main';

        /** @type {{ x: number, y: number } | null} 自定义位置（null 表示默认贴底居中） */
        this.position = null;

        /** @type {Record<string, boolean>} 锁定指示灯状态（本地显示用） */
        this.locks = { caps: false, num: true };

        /** @type {Record<string, ModifierSlot>} 修饰键状态机：off | latched | locked */
        this.modifiers = {
            shift: { state: 'off', latchedAt: 0, keyDef: null, heldPointers: new Set() },
            ctrl: { state: 'off', latchedAt: 0, keyDef: null, heldPointers: new Set() },
            alt: { state: 'off', latchedAt: 0, keyDef: null, heldPointers: new Set() },
            meta: { state: 'off', latchedAt: 0, keyDef: null, heldPointers: new Set() },
        };

        /** @type {Map<number, ActivePointerEntry>} */
        this.activePointers = new Map();
        /** @type {Map<string, any>} 已发送 keydown 但尚未 keyup 的键（按 code 跟踪，防止卡键） */
        this.pressedDownCodes = new Map();
        /** @type {Array<{ btn: HTMLButtonElement, keyDef: any, mainEl: HTMLSpanElement, subEl: HTMLSpanElement | null }>} */
        this.renderedKeys = [];

        const dom = this.#parseTemplate(templateHtml);
        this.panel = dom.panel;
        this.bodyEl = dom.bodyEl;
        this.statusEl = dom.statusEl;
        this.dragHandle = dom.dragHandle;
        this.tabButtons = dom.tabButtons;

        this.overlay.appendChild(this.panel);
        this.#bindPanelEvents();
        this.#applyVisualSettings();
        this.#bindGlobalEvents();
        this.#renderLayout(this.currentLayout);
    }

    #readSettings() {
        const s = this.ctx.storage;
        return {
            dispatchMode: s.get('dispatchMode', 'event') === 'direct' ? 'direct' : 'event',
            stickyModifiers: Boolean(s.get('stickyModifiers', true)),
            keyRepeat: Boolean(s.get('keyRepeat', true)),
            opacity: Math.min(1, Math.max(0.3, Number(s.get('opacity', 0.92)) || 0.92)),
            scale: Math.min(1.4, Math.max(0.7, Number(s.get('scale', 1)) || 1)),
            defaultLayout: String(s.get('defaultLayout', 'main') || 'main'),
        };
    }

    /**
     * @param {string} templateHtml
     */
    #parseTemplate(templateHtml) {
        const doc = new DOMParser().parseFromString(templateHtml, 'text/html');
        const panel = /** @type {HTMLElement | null} */ (doc.querySelector('[data-vkbd-panel]'));
        if (!panel) {
            throw new Error('[virtual-keyboard] Missing [data-vkbd-panel] in template.html');
        }

        const bodyEl = /** @type {HTMLElement | null} */ (panel.querySelector('[data-vkbd-body]'));
        const dragHandle = /** @type {HTMLElement | null} */ (panel.querySelector('[data-vkbd-drag-handle]'));
        if (!bodyEl || !dragHandle) {
            throw new Error('[virtual-keyboard] Missing required layout containers in template.html');
        }

        const statusEl = /** @type {HTMLElement | null} */ (panel.querySelector('[data-vkbd-status]'));
        const tabButtons = /** @type {HTMLButtonElement[]} */ (
            Array.from(panel.querySelectorAll('[data-vkbd-layout]'))
        );

        return { panel, bodyEl, statusEl, dragHandle, tabButtons };
    }

    #bindPanelEvents() {
        const { signal } = this.abortController;

        // 阻止事件穿透到下层远端画面
        for (const evt of ['pointerdown', 'touchstart', 'wheel', 'contextmenu']) {
            this.panel.addEventListener(
                evt,
                (e) => {
                    e.stopPropagation();
                    if (evt === 'contextmenu') e.preventDefault();
                },
                { signal }
            );
        }

        for (const tabBtn of this.tabButtons) {
            tabBtn.addEventListener(
                'click',
                () => {
                    const layout = tabBtn.dataset.vkbdLayout;
                    if (layout) this.setLayout(layout);
                },
                { signal }
            );
        }

        this.panel.querySelector('[data-vkbd-close]')?.addEventListener('click', () => this.hide(), { signal });
        this.panel.querySelector('[data-vkbd-release-all]')?.addEventListener(
            'click',
            () => this.releaseAllKeys(),
            { signal }
        );
        this.panel.querySelector('[data-vkbd-reset-pos]')?.addEventListener(
            'click',
            () => {
                this.position = null;
                this.#reposition();
            },
            { signal }
        );

        this.#bindDrag(signal);
    }

    #bindGlobalEvents() {
        const { signal } = this.abortController;

        window.addEventListener('resize', () => this.#reposition(), { signal });
        window.addEventListener('blur', () => this.releaseAllKeys(), { signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) this.releaseAllKeys();
            },
            { signal }
        );

        this.ctx.storage.onChange(() => {
            this.settings = this.#readSettings();
            this.#applyVisualSettings();
            this.#reposition();
        });
    }

    /**
     * @param {AbortSignal} signal
     */
    #bindDrag(signal) {
        /** @type {number | null} */
        let dragPointerId = null;
        let startX = 0;
        let startY = 0;
        let originX = 0;
        let originY = 0;

        this.dragHandle.addEventListener(
            'pointerdown',
            (e) => {
                if (e.target instanceof Element && e.target.closest('button')) return;
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                e.preventDefault();

                const rect = this.panel.getBoundingClientRect();
                const parentRect = this.overlay.getBoundingClientRect();
                originX = rect.left - parentRect.left;
                originY = rect.top - parentRect.top;
                startX = e.clientX;
                startY = e.clientY;
                dragPointerId = e.pointerId;

                this.panel.classList.add('is-dragging');
                this.dragHandle.setPointerCapture(dragPointerId);
            },
            { signal }
        );

        this.dragHandle.addEventListener(
            'pointermove',
            (e) => {
                if (dragPointerId === null || e.pointerId !== dragPointerId) return;
                this.position = {
                    x: originX + (e.clientX - startX),
                    y: originY + (e.clientY - startY),
                };
                this.#reposition();
            },
            { signal }
        );

        /** @param {PointerEvent} e */
        const endDrag = (e) => {
            if (dragPointerId === null || e.pointerId !== dragPointerId) return;
            if (this.dragHandle.hasPointerCapture(dragPointerId)) {
                this.dragHandle.releasePointerCapture(dragPointerId);
            }
            dragPointerId = null;
            this.panel.classList.remove('is-dragging');
        };

        this.dragHandle.addEventListener('pointerup', endDrag, { signal });
        this.dragHandle.addEventListener('pointercancel', endDrag, { signal });
    }

    #applyVisualSettings() {
        this.panel.style.setProperty('--vkbd-opacity', String(this.settings.opacity));
        this.panel.style.setProperty('--vkbd-scale', String(this.settings.scale));
    }

    #reposition() {
        if (!this.visible || this.destroyed) return;
        const parentW = this.overlay.clientWidth || window.innerWidth;
        const parentH = this.overlay.clientHeight || window.innerHeight;
        const panelW = this.panel.offsetWidth || 600;
        const panelH = this.panel.offsetHeight || 240;

        let rawX;
        let rawY;
        if (this.position) {
            rawX = this.position.x;
            rawY = this.position.y;
        } else {
            rawX = (parentW - panelW) / 2;
            rawY = parentH - panelH - 16;
        }

        const maxX = Math.max(EDGE_MARGIN, parentW - panelW - EDGE_MARGIN);
        const maxY = Math.max(EDGE_MARGIN, parentH - panelH - EDGE_MARGIN);
        const x = Math.round(Math.max(EDGE_MARGIN, Math.min(maxX, rawX)));
        const y = Math.round(Math.max(EDGE_MARGIN, Math.min(maxY, rawY)));

        this.panel.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }

    /**
     * @param {HTMLElement | null | undefined} btn
     */
    attachToggleButton(btn) {
        this.toggleBtn = btn || null;
        this.toggleBtn?.classList.toggle('is-active', this.visible);
    }

    show() {
        if (this.destroyed || this.visible) return;
        this.visible = true;
        this.panel.hidden = false;
        this.toggleBtn?.classList.add('is-active');
        requestAnimationFrame(() => this.#reposition());
    }

    hide() {
        if (!this.visible) return;
        this.releaseAllKeys();
        this.visible = false;
        this.panel.hidden = true;
        this.toggleBtn?.classList.remove('is-active');
    }

    toggle() {
        if (this.visible) {
            this.hide();
        } else {
            this.show();
        }
    }

    /**
     * @param {string} layoutName
     */
    setLayout(layoutName) {
        if (!LAYOUT_MAP[layoutName] || layoutName === this.currentLayout) return;
        this.currentLayout = layoutName;
        this.#renderLayout(layoutName);
        requestAnimationFrame(() => this.#reposition());
    }

    /**
     * @param {string} layoutName
     */
    #renderLayout(layoutName) {
        const rows = LAYOUT_MAP[layoutName];
        if (!rows) return;

        this.panel.dataset.layout = layoutName;
        for (const tabBtn of this.tabButtons) {
            tabBtn.classList.toggle('is-active', tabBtn.dataset.vkbdLayout === layoutName);
        }

        this.renderedKeys = [];
        const frag = document.createDocumentFragment();

        for (const row of rows) {
            const rowEl = document.createElement('div');
            rowEl.className = 'scrmux-vkbd-row';

            for (const keyDef of row) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = keyDef.fn ? 'scrmux-vkbd-key scrmux-vkbd-key--fn' : 'scrmux-vkbd-key';
                btn.style.setProperty('--vkbd-w', String(keyDef.width));
                btn.dataset.code = keyDef.code;

                /** @type {HTMLSpanElement | null} */
                let subEl = null;
                if (!isLetterKey(keyDef) && keyDef.shiftLabel && keyDef.shiftLabel !== keyDef.label) {
                    subEl = document.createElement('span');
                    subEl.className = 'scrmux-vkbd-key-sub';
                    subEl.textContent = keyDef.shiftLabel;
                    btn.appendChild(subEl);
                }

                const mainEl = document.createElement('span');
                mainEl.className = 'scrmux-vkbd-key-main';
                btn.appendChild(mainEl);

                btn.addEventListener('pointerdown', (e) => this.#onKeyPointerDown(e, keyDef, btn));
                btn.addEventListener('pointerup', (e) => this.#onKeyPointerUp(e));
                btn.addEventListener('pointercancel', (e) => this.#onKeyPointerUp(e));
                btn.addEventListener('lostpointercapture', (e) => this.#onKeyPointerUp(e));

                rowEl.appendChild(btn);
                this.renderedKeys.push({ btn, keyDef, mainEl, subEl });
            }

            frag.appendChild(rowEl);
        }

        this.bodyEl.replaceChildren(frag);
        this.#syncKeyVisuals();
    }

    /**
     * @param {string} modName
     */
    #isModifierActive(modName) {
        const m = this.modifiers[modName];
        return Boolean(m && (m.state !== 'off' || m.heldPointers.size > 0));
    }

    #getModifierFlags() {
        return {
            shift: this.#isModifierActive('shift'),
            ctrl: this.#isModifierActive('ctrl'),
            alt: this.#isModifierActive('alt'),
            meta: this.#isModifierActive('meta'),
        };
    }

    #getModifierBitmask() {
        const f = this.#getModifierFlags();
        return (
            (f.shift ? MOD_MASK.SHIFT : 0) |
            (f.ctrl ? MOD_MASK.CTRL : 0) |
            (f.alt ? MOD_MASK.ALT : 0) |
            (f.meta ? MOD_MASK.META : 0)
        );
    }

    /**
     * @param {number} action
     * @param {any} keyDef
     * @param {number} [repeat]
     */
    #dispatchKey(action, keyDef, repeat = 0) {
        const modFlags = this.#getModifierFlags();
        const effectiveKey = resolveEffectiveKey(keyDef, {
            shift: modFlags.shift,
            caps: this.locks.caps,
        });

        if (action === ACTION_DOWN) {
            this.pressedDownCodes.set(keyDef.code, keyDef);
        } else {
            this.pressedDownCodes.delete(keyDef.code);
        }

        if (this.settings.dispatchMode === 'direct') {
            this.ctx.net.sendKeyboard(action, keyDef.keyCode, repeat, this.#getModifierBitmask());
            return;
        }

        const eventType = action === ACTION_DOWN ? 'keydown' : 'keyup';
        const evt = new KeyboardEvent(eventType, {
            key: effectiveKey,
            code: keyDef.code,
            keyCode: keyDef.keyCode,
            which: keyDef.keyCode,
            location: keyDef.location || 0,
            repeat: repeat > 0,
            shiftKey: modFlags.shift,
            ctrlKey: modFlags.ctrl,
            altKey: modFlags.alt,
            metaKey: modFlags.meta,
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(evt);
    }

    /**
     * @param {PointerEvent} e
     * @param {any} keyDef
     * @param {HTMLElement} btn
     */
    #onKeyPointerDown(e, keyDef, btn) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        e.stopPropagation();

        if (this.activePointers.has(e.pointerId)) return;
        try {
            btn.setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }

        /** @type {ActivePointerEntry} */
        const entry = {
            keyDef,
            btn,
            repeatTimer: null,
            repeatInterval: null,
            usedAsChord: false,
        };
        this.activePointers.set(e.pointerId, entry);
        btn.classList.add('is-pressed');

        if (keyDef.modifier) {
            const mod = this.modifiers[keyDef.modifier];
            const wasActive = this.#isModifierActive(keyDef.modifier);
            mod.heldPointers.add(e.pointerId);
            mod.keyDef = keyDef;
            if (!wasActive) {
                this.#dispatchKey(ACTION_DOWN, keyDef, 0);
            }
            this.#syncKeyVisuals();
            return;
        }

        // 若有其他手指正按着修饰键，标记为多指组合键（松手直接释放，不进入粘滞）
        for (const active of this.activePointers.values()) {
            if (active.keyDef.modifier) {
                active.usedAsChord = true;
            }
        }

        if (keyDef.toggle === 'caps') {
            this.locks.caps = !this.locks.caps;
        } else if (keyDef.toggle === 'num') {
            this.locks.num = !this.locks.num;
        }

        this.#dispatchKey(ACTION_DOWN, keyDef, 0);
        this.#syncKeyVisuals();

        if (this.settings.keyRepeat && !keyDef.toggle) {
            let repeatCount = 0;
            entry.repeatTimer = setTimeout(() => {
                entry.repeatInterval = setInterval(() => {
                    repeatCount += 1;
                    this.#dispatchKey(ACTION_DOWN, keyDef, repeatCount);
                }, REPEAT_INTERVAL_MS);
            }, REPEAT_DELAY_MS);
        }
    }

    /**
     * @param {PointerEvent} e
     */
    #onKeyPointerUp(e) {
        const entry = this.activePointers.get(e.pointerId);
        if (!entry) return;
        this.activePointers.delete(e.pointerId);

        if (entry.repeatTimer !== null) clearTimeout(entry.repeatTimer);
        if (entry.repeatInterval !== null) clearInterval(entry.repeatInterval);
        entry.btn.classList.remove('is-pressed');

        const { keyDef } = entry;

        if (keyDef.modifier) {
            const mod = this.modifiers[keyDef.modifier];
            mod.heldPointers.delete(e.pointerId);

            // 若还有另一只手按着同名修饰键，保持按下
            if (mod.heldPointers.size > 0) {
                this.#syncKeyVisuals();
                return;
            }

            if (entry.usedAsChord || !this.settings.stickyModifiers) {
                mod.state = 'off';
                this.#dispatchKey(ACTION_UP, keyDef, 0);
            } else if (mod.state === 'off') {
                mod.state = 'latched';
                mod.latchedAt = Date.now();
            } else if (mod.state === 'latched') {
                if (Date.now() - mod.latchedAt <= DOUBLE_TAP_LOCK_MS) {
                    mod.state = 'locked';
                } else {
                    mod.state = 'off';
                    this.#dispatchKey(ACTION_UP, keyDef, 0);
                }
            } else {
                mod.state = 'off';
                this.#dispatchKey(ACTION_UP, keyDef, 0);
            }

            this.#syncKeyVisuals();
            return;
        }

        this.#dispatchKey(ACTION_UP, keyDef, 0);

        // 非修饰键释放后，自动弹起所有单次粘滞（latched）的修饰键
        for (const modName of Object.keys(this.modifiers)) {
            const mod = this.modifiers[modName];
            if (mod.state === 'latched' && mod.heldPointers.size === 0) {
                mod.state = 'off';
                if (mod.keyDef) {
                    this.#dispatchKey(ACTION_UP, mod.keyDef, 0);
                }
            }
        }

        this.#syncKeyVisuals();
    }

    #syncKeyVisuals() {
        const modFlags = this.#getModifierFlags();
        const labelState = { shift: modFlags.shift, caps: this.locks.caps };

        for (const { btn, keyDef, mainEl, subEl } of this.renderedKeys) {
            mainEl.textContent = resolveDisplayLabel(keyDef, labelState);
            if (subEl) {
                subEl.textContent = modFlags.shift ? keyDef.label : (keyDef.shiftLabel || '');
            }

            if (keyDef.modifier) {
                const mod = this.modifiers[keyDef.modifier];
                btn.classList.toggle('is-latched', mod.state === 'latched');
                btn.classList.toggle('is-locked', mod.state === 'locked');
            } else if (keyDef.toggle) {
                btn.classList.toggle('is-locked', Boolean(this.locks[keyDef.toggle]));
            }
        }

        if (this.statusEl) {
            const badges = [];
            for (const [name, label] of [
                ['ctrl', 'Ctrl'],
                ['alt', 'Alt'],
                ['shift', 'Shift'],
                ['meta', 'Win'],
            ]) {
                const st = this.modifiers[name].state;
                if (st === 'locked') badges.push(`${label}🔒`);
                else if (st === 'latched' || this.modifiers[name].heldPointers.size > 0) badges.push(label);
            }
            if (this.locks.caps) badges.push('CAPS');
            this.statusEl.textContent = badges.join(' + ');
        }
    }

    releaseAllKeys() {
        for (const entry of this.activePointers.values()) {
            if (entry.repeatTimer !== null) clearTimeout(entry.repeatTimer);
            if (entry.repeatInterval !== null) clearInterval(entry.repeatInterval);
            entry.btn.classList.remove('is-pressed');
        }
        this.activePointers.clear();

        for (const mod of Object.values(this.modifiers)) {
            mod.state = 'off';
            mod.heldPointers.clear();
        }

        for (const keyDef of Array.from(this.pressedDownCodes.values())) {
            this.#dispatchKey(ACTION_UP, keyDef, 0);
        }
        this.pressedDownCodes.clear();
        this.#syncKeyVisuals();
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.releaseAllKeys();
        this.abortController.abort();
        this.toggleBtn?.classList.remove('is-active');
        this.toggleBtn = null;
        this.panel?.remove();
    }
}