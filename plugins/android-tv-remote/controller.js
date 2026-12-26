// plugins/android-tv-remote/controller.js
import { INPUT_ACTION } from '@scrmux/sdk';
import {
    DEFAULT_STATE,
    DIRECTION_TO_KEYCODE,
    EDGE_MARGIN_PX,
    HAPTIC_DURATION_MS,
    KEYCODES,
    LIMITS,
    REPEATABLE_KEYCODES,
    REPEAT_DELAY_MS,
    REPEAT_INTERVAL_MS,
    SWIPE_HOLD_THRESHOLD_PX,
    SWIPE_THRESHOLD_PX,
    TOOLBAR_GAP_PX,
    clampNumber,
    clampPosition,
    computeInitialPosition,
    detectSwipeDirection,
    resolveKeyboardShortcut,
    sanitizePosition,
} from './constants.js';
import { createTranslator } from './i18n.js';
import { createIcon } from './icons.js';

/**
 * @typedef {import('./constants.js').RemoteState} RemoteState
 * @typedef {import('./constants.js').RemoteMode} RemoteMode
 * @typedef {import('./constants.js').CardinalDirection} CardinalDirection
 * @typedef {{
 *   btn: HTMLElement,
 *   code: number,
 *   delayTimer: ReturnType<typeof setTimeout> | null,
 *   repeatInterval: ReturnType<typeof setInterval> | null,
 *   repeatCount: number,
 * }} ActivePointerEntry
 * @typedef {{
 *   pointerId: number,
 *   startX: number,
 *   startY: number,
 *   activeDirection: CardinalDirection | null,
 *   activeCode: number | null,
 *   swiped: boolean,
 *   delayTimer: ReturnType<typeof setTimeout> | null,
 *   repeatInterval: ReturnType<typeof setInterval> | null,
 *   repeatCount: number,
 * }} TouchpadGesture
 */

/**
 * Create a safe wrapper around `ctx.storage` that never throws and falls back to memory.
 * @param {any} storage
 */
function createSafeStorage(storage) {
    /** @type {Map<string, unknown>} */
    const memory = new Map();

    return {
        /**
         * @param {string} key
         * @param {unknown} fallback
         */
        get(key, fallback) {
            try {
                if (storage && typeof storage.get === 'function') {
                    const value = storage.get(key, fallback);
                    return value === undefined ? fallback : value;
                }
            } catch {
                // fall back to in-memory cache
            }
            return memory.has(key) ? memory.get(key) : fallback;
        },
        /**
         * @param {string} key
         * @param {unknown} value
         */
        set(key, value) {
            memory.set(key, value);
            try {
                if (storage && typeof storage.set === 'function') {
                    storage.set(key, value);
                }
            } catch {
                // keep in-memory copy
            }
        },
        /**
         * @param {(event: { key: string | null, newValue?: unknown }) => void} handler
         * @returns {() => void}
         */
        onChange(handler) {
            try {
                if (storage && typeof storage.onChange === 'function') {
                    const unsub = storage.onChange(handler);
                    return typeof unsub === 'function' ? unsub : () => {};
                }
            } catch {
                // ignore
            }
            return () => {};
        },
    };
}

export class AndroidTvRemoteController {
    /**
     * @param {{ ctx: any, overlay: HTMLElement }} options
     */
    constructor({ ctx, overlay }) {
        this.ctx = ctx;
        this.overlay = overlay;
        this.t = createTranslator(ctx.i18n);
        this.storage = createSafeStorage(ctx.storage);
        this.abortController = new AbortController();
        this.destroyed = false;

        /** @type {HTMLElement | null} */
        this.toggleBtn = null;
        /** @type {Map<number, ActivePointerEntry>} */
        this.activePointers = new Map();
        /** @type {Map<string, number>} */
        this.activeKeyboardKeys = new Map();
        /** @type {TouchpadGesture | null} */
        this.touchpadGesture = null;
        /** @type {Set<ReturnType<typeof setTimeout>>} */
        this.pendingTimers = new Set();
        /** @type {number | null} */
        this.pendingRaf = null;

        /** @type {RemoteState} */
        this.state = this.#loadState();

        this.#buildDom();
        this.#applyVisualState();
        this.#bindGlobalEvents();
        this.unsubStorage = this.storage.onChange((event) => this.#onStorageChange(event));
    }

    /**
     * @returns {RemoteState}
     */
    #loadState() {
        const s = this.storage;
        const rawMode = s.get('mode', DEFAULT_STATE.mode);
        /** @type {RemoteMode} */
        const mode = rawMode === 'touchpad' ? 'touchpad' : 'dpad';

        return {
            visible: Boolean(s.get('visible', DEFAULT_STATE.visible)),
            collapsed: Boolean(s.get('collapsed', DEFAULT_STATE.collapsed)),
            mode,
            extraKeys: Boolean(s.get('extraKeys', DEFAULT_STATE.extraKeys)),
            numpad: Boolean(s.get('numpad', DEFAULT_STATE.numpad)),
            opacity: clampNumber(s.get('opacity', DEFAULT_STATE.opacity), LIMITS.opacityMin, LIMITS.opacityMax, DEFAULT_STATE.opacity),
            scale: clampNumber(s.get('scale', DEFAULT_STATE.scale), LIMITS.scaleMin, LIMITS.scaleMax, DEFAULT_STATE.scale),
            haptics: Boolean(s.get('haptics', DEFAULT_STATE.haptics)),
            keyboardShortcuts: Boolean(s.get('keyboardShortcuts', DEFAULT_STATE.keyboardShortcuts)),
            touchpadHoldRepeat: Boolean(s.get('touchpadHoldRepeat', DEFAULT_STATE.touchpadHoldRepeat)),
            position: sanitizePosition(s.get('position', DEFAULT_STATE.position)),
        };
    }

    #persist(key, value) {
        this.storage.set(key, value);
    }

    #vibrate() {
        if (!this.state.haptics) return;
        try {
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                navigator.vibrate(HAPTIC_DURATION_MS);
            }
        } catch {
            // ignore unsupported or blocked haptics
        }
    }

    /**
     * @param {number} action
     * @param {number} code
     * @param {number} [repeat]
     */
    #sendKey(action, code, repeat = 0) {
        if (this.destroyed) return;
        this.ctx.net.sendKeyboard(action, code, repeat, 0);
    }

    #buildDom() {
        const { signal } = this.abortController;

        this.safeProbe = document.createElement('div');
        this.safeProbe.className = 'scrmux-tv-remote-safe-probe';
        this.safeProbe.setAttribute('aria-hidden', 'true');

        this.panel = document.createElement('div');
        this.panel.className = 'scrmux-tv-remote-panel';
        this.panel.setAttribute('role', 'region');
        this.panel.setAttribute('aria-label', this.t('region_label'));
        this.panel.hidden = true;

        // Prevent accidental pointer bleed-through to video surface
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

        // Header
        this.header = document.createElement('div');
        this.header.className = 'scrmux-tv-remote-header';
        this.header.title = this.t('drag_hint');

        const titleWrap = document.createElement('div');
        titleWrap.className = 'scrmux-tv-remote-title-wrap';
        titleWrap.appendChild(createIcon('remote', 'scrmux-tv-remote-icon-sm'));
        const titleEl = document.createElement('span');
        titleEl.className = 'scrmux-tv-remote-title';
        titleEl.textContent = this.t('title');
        titleWrap.appendChild(titleEl);

        const actions = document.createElement('div');
        actions.className = 'scrmux-tv-remote-header-actions';

        this.kbToggleBtn = this.#createHeaderBtn(
            'keyboard',
            this.t('toggle_keyboard'),
            () => this.setKeyboardShortcuts(!this.state.keyboardShortcuts)
        );
        this.collapseBtn = this.#createHeaderBtn(
            'chevronUp',
            this.t('collapse'),
            () => this.setCollapsed(!this.state.collapsed)
        );
        this.closeBtn = this.#createHeaderBtn(
            'close',
            this.t('hide'),
            () => this.hide(),
            'scrmux-tv-remote-close-btn'
        );

        actions.append(this.kbToggleBtn, this.collapseBtn, this.closeBtn);
        this.header.append(titleWrap, actions);
        this.#bindDrag(signal);

        // Body
        this.body = document.createElement('div');
        this.body.className = 'scrmux-tv-remote-body';

        // Mode switcher (D-pad / Touchpad)
        const modeBar = document.createElement('div');
        modeBar.className = 'scrmux-tv-remote-mode-bar';
        modeBar.setAttribute('role', 'group');
        modeBar.setAttribute('aria-label', this.t('switch_to_touchpad'));

        this.dpadModeBtn = this.#createModeBtn('dpad', this.t('mode_dpad'), this.t('switch_to_dpad'));
        this.touchpadModeBtn = this.#createModeBtn('touchpad', this.t('mode_touchpad'), this.t('switch_to_touchpad'));
        modeBar.append(this.dpadModeBtn, this.touchpadModeBtn);

        // Classic D-pad cross
        this.crossEl = document.createElement('div');
        this.crossEl.className = 'scrmux-tv-remote-cross';
        this.crossEl.append(
            document.createElement('span'),
            this.#createKeyBtn({ icon: 'up', ariaLabel: this.t('dpad_up'), code: KEYCODES.UP }),
            document.createElement('span'),
            this.#createKeyBtn({ icon: 'left', ariaLabel: this.t('dpad_left'), code: KEYCODES.LEFT }),
            this.#createKeyBtn({
                label: this.t('ok_short'),
                ariaLabel: this.t('dpad_ok'),
                code: KEYCODES.OK,
                className: 'scrmux-tv-remote-ok',
            }),
            this.#createKeyBtn({ icon: 'right', ariaLabel: this.t('dpad_right'), code: KEYCODES.RIGHT }),
            document.createElement('span'),
            this.#createKeyBtn({ icon: 'down', ariaLabel: this.t('dpad_down'), code: KEYCODES.DOWN }),
            document.createElement('span')
        );

        // Touchpad / swipe surface
        this.touchpadEl = document.createElement('div');
        this.touchpadEl.className = 'scrmux-tv-remote-touchpad';
        this.touchpadEl.setAttribute('role', 'application');
        this.touchpadEl.setAttribute('tabindex', '0');
        this.touchpadEl.setAttribute('aria-label', this.t('touchpad_aria'));

        /** @type {Record<CardinalDirection, SVGSVGElement>} */
        this.tpArrows = {
            up: createIcon('up', 'scrmux-tv-remote-icon-sm'),
            down: createIcon('down', 'scrmux-tv-remote-icon-sm'),
            left: createIcon('left', 'scrmux-tv-remote-icon-sm'),
            right: createIcon('right', 'scrmux-tv-remote-icon-sm'),
        };
        this.tpArrows.up.classList.add('scrmux-tv-remote-tp-arrow', 'scrmux-tv-remote-tp-up');
        this.tpArrows.down.classList.add('scrmux-tv-remote-tp-arrow', 'scrmux-tv-remote-tp-down');
        this.tpArrows.left.classList.add('scrmux-tv-remote-tp-arrow', 'scrmux-tv-remote-tp-left');
        this.tpArrows.right.classList.add('scrmux-tv-remote-tp-arrow', 'scrmux-tv-remote-tp-right');

        const tpHint = document.createElement('span');
        tpHint.className = 'scrmux-tv-remote-touchpad-hint';
        tpHint.textContent = this.t('touchpad_hint');

        this.touchpadEl.append(
            this.tpArrows.up,
            this.tpArrows.down,
            this.tpArrows.left,
            this.tpArrows.right,
            tpHint
        );
        this.#bindTouchpad(signal);

        // Core navigation row: Back, Home, Menu
        const navRow = document.createElement('div');
        navRow.className = 'scrmux-tv-remote-row';
        navRow.append(
            this.#createKeyBtn({ icon: 'back', ariaLabel: this.t('back'), code: KEYCODES.BACK }),
            this.#createKeyBtn({ icon: 'home', ariaLabel: this.t('home'), code: KEYCODES.HOME }),
            this.#createKeyBtn({ icon: 'menu', ariaLabel: this.t('menu'), code: KEYCODES.MENU })
        );

        // Media / volume row: Play/Pause, Vol-, Vol+
        const mediaRow = document.createElement('div');
        mediaRow.className = 'scrmux-tv-remote-row';
        mediaRow.append(
            this.#createKeyBtn({ icon: 'playPause', ariaLabel: this.t('play_pause'), code: KEYCODES.PLAY_PAUSE }),
            this.#createKeyBtn({ icon: 'volDown', ariaLabel: this.t('vol_down'), code: KEYCODES.VOL_DOWN }),
            this.#createKeyBtn({ icon: 'volUp', ariaLabel: this.t('vol_up'), code: KEYCODES.VOL_UP })
        );

        // Collapsible section toggles ('123' numpad + extra TV keys)
        const sectionToggles = document.createElement('div');
        sectionToggles.className = 'scrmux-tv-remote-section-toggles';

        this.numpadToggleBtn = document.createElement('button');
        this.numpadToggleBtn.type = 'button';
        this.numpadToggleBtn.className = 'scrmux-tv-remote-btn scrmux-tv-remote-extra-toggle';
        this.numpadToggleBtn.setAttribute('aria-expanded', String(this.state.numpad));
        this.numpadToggleBtn.setAttribute('aria-label', this.t('numpad_aria'));
        const numpadLabel = document.createElement('span');
        numpadLabel.textContent = this.t('numpad_toggle');
        this.numpadToggleIcon = createIcon('chevronDown', 'scrmux-tv-remote-icon-sm');
        this.numpadToggleBtn.append(numpadLabel, this.numpadToggleIcon);
        this.numpadToggleBtn.addEventListener(
            'click',
            () => this.setNumpad(!this.state.numpad),
            { signal }
        );

        this.extraToggleBtn = document.createElement('button');
        this.extraToggleBtn.type = 'button';
        this.extraToggleBtn.className = 'scrmux-tv-remote-btn scrmux-tv-remote-extra-toggle';
        this.extraToggleBtn.setAttribute('aria-expanded', String(this.state.extraKeys));
        this.extraToggleBtn.setAttribute('aria-label', this.t('extra_keys_aria'));
        this.extraToggleLabel = document.createElement('span');
        this.extraToggleLabel.textContent = this.t('extra_keys');
        this.extraToggleIcon = createIcon('chevronDown', 'scrmux-tv-remote-icon-sm');
        this.extraToggleBtn.append(this.extraToggleLabel, this.extraToggleIcon);
        this.extraToggleBtn.addEventListener(
            'click',
            () => this.setExtraKeys(!this.state.extraKeys),
            { signal }
        );

        sectionToggles.append(this.numpadToggleBtn, this.extraToggleBtn);

        // Collapsible numeric keypad (3x4: 1-9, DEL, 0, ENTER)
        this.numpadEl = document.createElement('div');
        this.numpadEl.className = 'scrmux-tv-remote-numpad';
        for (const digit of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
            const label = String(digit);
            this.numpadEl.appendChild(
                this.#createKeyBtn({
                    label,
                    ariaLabel: this.t('numpad_digit', { digit: label }),
                    code: KEYCODES.NUM_0 + digit,
                })
            );
        }
        this.numpadEl.append(
            this.#createKeyBtn({
                icon: 'backspace',
                ariaLabel: this.t('numpad_del'),
                code: KEYCODES.DEL,
                className: 'scrmux-tv-remote-numpad-action',
            }),
            this.#createKeyBtn({
                label: '0',
                ariaLabel: this.t('numpad_digit', { digit: '0' }),
                code: KEYCODES.NUM_0,
            }),
            this.#createKeyBtn({
                icon: 'enter',
                ariaLabel: this.t('numpad_enter'),
                code: KEYCODES.ENTER,
                className: 'scrmux-tv-remote-numpad-enter',
            })
        );

        this.extraEl = document.createElement('div');
        this.extraEl.className = 'scrmux-tv-remote-extra';

        const extraRow1 = document.createElement('div');
        extraRow1.className = 'scrmux-tv-remote-extra-row';
        extraRow1.append(
            this.#createKeyBtn({ label: this.t('ch_down_label'), ariaLabel: this.t('ch_down'), code: KEYCODES.CH_DOWN }),
            this.#createKeyBtn({ icon: 'mute', ariaLabel: this.t('mute'), code: KEYCODES.MUTE }),
            this.#createKeyBtn({ label: this.t('ch_up_label'), ariaLabel: this.t('ch_up'), code: KEYCODES.CH_UP })
        );

        const extraRow2 = document.createElement('div');
        extraRow2.className = 'scrmux-tv-remote-extra-row';
        extraRow2.append(
            this.#createKeyBtn({ icon: 'rewind', ariaLabel: this.t('rewind'), code: KEYCODES.REWIND }),
            this.#createKeyBtn({ icon: 'search', ariaLabel: this.t('search'), code: KEYCODES.SEARCH }),
            this.#createKeyBtn({ icon: 'fastForward', ariaLabel: this.t('fast_forward'), code: KEYCODES.FAST_FORWARD })
        );

        const extraBottom = document.createElement('div');
        extraBottom.className = 'scrmux-tv-remote-extra-bottom';
        const powerBtn = this.#createKeyBtn({
            icon: 'power',
            label: this.t('power'),
            ariaLabel: this.t('power'),
            code: KEYCODES.POWER,
            className: 'scrmux-tv-remote-power-btn',
        });
        powerBtn.style.gridColumn = '1 / -1';
        extraBottom.appendChild(powerBtn);

        this.extraEl.append(extraRow1, extraRow2, extraBottom);

        this.body.append(modeBar, this.crossEl, this.touchpadEl, navRow, mediaRow, sectionToggles, this.numpadEl, this.extraEl);
        this.panel.append(this.header, this.body);
        this.overlay.append(this.safeProbe, this.panel);
    }

    /**
     * @param {Parameters<typeof createIcon>[0]} iconName
     * @param {string} ariaLabel
     * @param {() => void} onClick
     * @param {string} [extraClass]
     */
    #createHeaderBtn(iconName, ariaLabel, onClick, extraClass = '') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `scrmux-tv-remote-btn scrmux-tv-remote-hdr-btn ${extraClass}`.trim();
        btn.setAttribute('aria-label', ariaLabel);
        btn.title = ariaLabel;
        btn.appendChild(createIcon(iconName, 'scrmux-tv-remote-icon-sm'));
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            onClick();
        }, { signal: this.abortController.signal });
        return btn;
    }

    /**
     * @param {RemoteMode} mode
     * @param {string} label
     * @param {string} ariaLabel
     */
    #createModeBtn(mode, label, ariaLabel) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scrmux-tv-remote-btn scrmux-tv-remote-mode-btn';
        btn.setAttribute('aria-label', ariaLabel);
        btn.appendChild(createIcon(mode === 'dpad' ? 'dpad' : 'touchpad', 'scrmux-tv-remote-icon-sm'));
        const span = document.createElement('span');
        span.textContent = label;
        btn.appendChild(span);
        btn.addEventListener('click', () => this.setMode(mode), { signal: this.abortController.signal });
        return btn;
    }

    /**
     * @param {{
     *   icon?: Parameters<typeof createIcon>[0],
     *   label?: string,
     *   ariaLabel: string,
     *   code: number,
     *   className?: string,
     * }} opts
     */
    #createKeyBtn({ icon, label, ariaLabel, code, className = '' }) {
        const { signal } = this.abortController;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `scrmux-tv-remote-btn ${className}`.trim();
        btn.setAttribute('aria-label', ariaLabel);
        btn.title = ariaLabel;
        btn.dataset.keycode = String(code);

        if (icon) btn.appendChild(createIcon(icon));
        if (label) {
            const span = document.createElement('span');
            span.textContent = label;
            btn.appendChild(span);
        }

        btn.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0 && ev.pointerType === 'mouse') return;
            ev.preventDefault();
            ev.stopPropagation();
            this.#pressButton(ev.pointerId, btn, code);
        }, { signal });

        for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            btn.addEventListener(evt, (ev) => {
                this.#releasePointer(/** @type {PointerEvent} */ (ev).pointerId);
            }, { signal });
        }

        return btn;
    }

    /**
     * @param {number} pointerId
     * @param {HTMLElement} btn
     * @param {number} code
     */
    #pressButton(pointerId, btn, code) {
        if (this.activePointers.has(pointerId)) return;

        /** @type {ActivePointerEntry} */
        const entry = {
            btn,
            code,
            delayTimer: null,
            repeatInterval: null,
            repeatCount: 0,
        };
        this.activePointers.set(pointerId, entry);
        btn.classList.add('is-pressed');

        try {
            btn.setPointerCapture?.(pointerId);
        } catch {
            // ignore synthetic pointer events
        }

        this.#vibrate();
        this.#sendKey(INPUT_ACTION.DOWN, code, 0);

        if (REPEATABLE_KEYCODES.has(code)) {
            entry.delayTimer = setTimeout(() => {
                entry.delayTimer = null;
                if (!this.activePointers.has(pointerId) || this.destroyed) return;
                entry.repeatInterval = setInterval(() => {
                    if (!this.activePointers.has(pointerId) || this.destroyed) {
                        this.#clearEntryTimers(entry);
                        return;
                    }
                    entry.repeatCount += 1;
                    this.#vibrate();
                    this.#sendKey(INPUT_ACTION.DOWN, code, entry.repeatCount);
                }, REPEAT_INTERVAL_MS);
            }, REPEAT_DELAY_MS);
        }
    }

    /**
     * @param {ActivePointerEntry} entry
     */
    #clearEntryTimers(entry) {
        if (entry.delayTimer !== null) {
            clearTimeout(entry.delayTimer);
            entry.delayTimer = null;
        }
        if (entry.repeatInterval !== null) {
            clearInterval(entry.repeatInterval);
            entry.repeatInterval = null;
        }
    }

    /**
     * @param {number} pointerId
     */
    #releasePointer(pointerId) {
        const entry = this.activePointers.get(pointerId);
        if (!entry) return;
        this.activePointers.delete(pointerId);
        this.#clearEntryTimers(entry);
        entry.btn.classList.remove('is-pressed');
        this.#sendKey(INPUT_ACTION.UP, entry.code, 0);
    }

    /**
     * @param {AbortSignal} signal
     */
    #bindTouchpad(signal) {
        this.touchpadEl.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0 && ev.pointerType === 'mouse') return;
            ev.preventDefault();
            ev.stopPropagation();

            if (this.touchpadGesture) {
                this.#endTouchpadGesture(true);
            }

            try {
                this.touchpadEl.setPointerCapture?.(ev.pointerId);
            } catch {
                // ignore
            }

            this.#spawnRipple(ev.clientX, ev.clientY);
            this.touchpadGesture = {
                pointerId: ev.pointerId,
                startX: ev.clientX,
                startY: ev.clientY,
                activeDirection: null,
                activeCode: null,
                swiped: false,
                delayTimer: null,
                repeatInterval: null,
                repeatCount: 0,
            };
        }, { signal });

        this.touchpadEl.addEventListener('pointermove', (ev) => {
            const g = this.touchpadGesture;
            if (!g || g.pointerId !== ev.pointerId) return;

            const dx = ev.clientX - g.startX;
            const dy = ev.clientY - g.startY;
            const dir = detectSwipeDirection(dx, dy, SWIPE_THRESHOLD_PX);
            if (!dir) return;

            const dist = Math.hypot(dx, dy);
            if (dir !== g.activeDirection) {
                this.#releaseTouchpadKey(g);
                const code = DIRECTION_TO_KEYCODE[dir];
                g.activeDirection = dir;
                g.activeCode = code;
                g.swiped = true;
                g.repeatCount = 0;
                this.#highlightTouchpadArrow(dir);
                this.#vibrate();
                this.#sendKey(INPUT_ACTION.DOWN, code, 0);
            }

            if (
                this.state.touchpadHoldRepeat &&
                dist >= SWIPE_HOLD_THRESHOLD_PX &&
                g.delayTimer === null &&
                g.repeatInterval === null &&
                g.activeCode !== null
            ) {
                const code = g.activeCode;
                g.delayTimer = setTimeout(() => {
                    g.delayTimer = null;
                    if (this.touchpadGesture !== g || g.activeCode !== code || this.destroyed) return;
                    g.repeatInterval = setInterval(() => {
                        if (this.touchpadGesture !== g || g.activeCode !== code || this.destroyed) {
                            this.#clearTouchpadTimers(g);
                            return;
                        }
                        g.repeatCount += 1;
                        this.#vibrate();
                        this.#sendKey(INPUT_ACTION.DOWN, code, g.repeatCount);
                    }, REPEAT_INTERVAL_MS);
                }, REPEAT_DELAY_MS);
            }
        }, { signal });

        const finish = (ev, cancelled) => {
            if (!this.touchpadGesture || this.touchpadGesture.pointerId !== ev.pointerId) return;
            this.#endTouchpadGesture(cancelled);
        };

        this.touchpadEl.addEventListener('pointerup', (ev) => finish(ev, false), { signal });
        this.touchpadEl.addEventListener('pointercancel', (ev) => finish(ev, true), { signal });
        this.touchpadEl.addEventListener('lostpointercapture', (ev) => finish(ev, true), { signal });
    }

    /**
     * @param {TouchpadGesture} g
     */
    #clearTouchpadTimers(g) {
        if (g.delayTimer !== null) {
            clearTimeout(g.delayTimer);
            g.delayTimer = null;
        }
        if (g.repeatInterval !== null) {
            clearInterval(g.repeatInterval);
            g.repeatInterval = null;
        }
    }

    /**
     * @param {TouchpadGesture} g
     */
    #releaseTouchpadKey(g) {
        this.#clearTouchpadTimers(g);
        if (g.activeCode !== null) {
            const code = g.activeCode;
            g.activeCode = null;
            g.activeDirection = null;
            this.#sendKey(INPUT_ACTION.UP, code, 0);
        }
        this.#highlightTouchpadArrow(null);
    }

    /**
     * @param {boolean} cancelled
     */
    #endTouchpadGesture(cancelled) {
        const g = this.touchpadGesture;
        if (!g) return;
        this.touchpadGesture = null;

        if (g.activeCode !== null) {
            this.#releaseTouchpadKey(g);
            return;
        }

        this.#clearTouchpadTimers(g);
        this.#highlightTouchpadArrow(null);

        if (!cancelled && !g.swiped) {
            // Single tap fires OK (23)
            this.#vibrate();
            this.#sendKey(INPUT_ACTION.DOWN, KEYCODES.OK, 0);
            const timer = setTimeout(() => {
                this.pendingTimers.delete(timer);
                this.#sendKey(INPUT_ACTION.UP, KEYCODES.OK, 0);
            }, 35);
            this.pendingTimers.add(timer);
        }
    }

    /**
     * @param {CardinalDirection | null} activeDir
     */
    #highlightTouchpadArrow(activeDir) {
        for (const dir of /** @type {CardinalDirection[]} */ (['up', 'down', 'left', 'right'])) {
            this.tpArrows[dir].classList.toggle('is-active', dir === activeDir);
        }
    }

    /**
     * @param {number} clientX
     * @param {number} clientY
     */
    #spawnRipple(clientX, clientY) {
        const rect = this.touchpadEl.getBoundingClientRect();
        const ripple = document.createElement('span');
        ripple.className = 'scrmux-tv-remote-ripple';
        ripple.style.left = `${Math.round(clientX - rect.left)}px`;
        ripple.style.top = `${Math.round(clientY - rect.top)}px`;
        this.touchpadEl.appendChild(ripple);
        const timer = setTimeout(() => {
            this.pendingTimers.delete(timer);
            ripple.remove();
        }, 380);
        this.pendingTimers.add(timer);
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

        this.header.addEventListener('pointerdown', (ev) => {
            if (ev.target instanceof Element && ev.target.closest('button')) return;
            if (ev.button !== 0 && ev.pointerType === 'mouse') return;
            ev.preventDefault();

            const rect = this.panel.getBoundingClientRect();
            originX = rect.left;
            originY = rect.top;
            startX = ev.clientX;
            startY = ev.clientY;
            dragPointerId = ev.pointerId;

            this.panel.classList.add('is-dragging');
            try {
                this.header.setPointerCapture?.(ev.pointerId);
            } catch {
                // ignore
            }
        }, { signal });

        this.header.addEventListener('pointermove', (ev) => {
            if (dragPointerId === null || ev.pointerId !== dragPointerId) return;
            this.state.position = {
                x: originX + (ev.clientX - startX),
                y: originY + (ev.clientY - startY),
            };
            this.#reposition();
        }, { signal });

        const endDrag = (ev) => {
            if (dragPointerId === null || ev.pointerId !== dragPointerId) return;
            dragPointerId = null;
            this.panel.classList.remove('is-dragging');
            try {
                if (this.header.hasPointerCapture?.(ev.pointerId)) {
                    this.header.releasePointerCapture(ev.pointerId);
                }
            } catch {
                // ignore
            }
            if (this.state.position) {
                const clamped = this.#reposition();
                if (clamped) {
                    this.state.position = clamped;
                    this.#persist('position', clamped);
                }
            }
        };

        this.header.addEventListener('pointerup', endDrag, { signal });
        this.header.addEventListener('pointercancel', endDrag, { signal });
        this.header.addEventListener('lostpointercapture', endDrag, { signal });
    }

    #measureSafeArea() {
        try {
            if (typeof getComputedStyle === 'function' && this.safeProbe) {
                const cs = getComputedStyle(this.safeProbe);
                return {
                    top: parseFloat(cs.paddingTop) || 0,
                    right: parseFloat(cs.paddingRight) || 0,
                    bottom: parseFloat(cs.paddingBottom) || 0,
                    left: parseFloat(cs.paddingLeft) || 0,
                };
            }
        } catch {
            // ignore
        }
        return { top: 0, right: 0, bottom: 0, left: 0 };
    }

    #measureToolbar() {
        try {
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
                return null;
            }
            const el = document.querySelector('.toolbar-container');
            if (!el || typeof el.getBoundingClientRect !== 'function') return null;
            const rect = el.getBoundingClientRect();
            const width = typeof rect.width === 'number' ? rect.width : rect.right - rect.left;
            const height = typeof rect.height === 'number' ? rect.height : rect.bottom - rect.top;
            if (!(width > 0 && height > 0)) return null;
            const anchor =
                el.getAttribute?.('data-anchor') ||
                (el instanceof HTMLElement ? el.dataset?.anchor : null) ||
                null;
            return { rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width, height }, anchor };
        } catch {
            // ignore
        }
        return null;
    }

    #scheduleReposition() {
        if (this.destroyed || !this.state.visible) return;
        if (typeof requestAnimationFrame !== 'function') return;
        if (this.pendingRaf !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.pendingRaf);
        }
        this.pendingRaf = requestAnimationFrame(() => {
            this.pendingRaf = null;
            this.#reposition();
        });
    }

    #reposition() {
        if (this.destroyed || !this.state.visible) return null;

        const viewportWidth = window.innerWidth || 1280;
        const viewportHeight = window.innerHeight || 720;
        const panelWidth = this.panel.offsetWidth || Math.round(228 * this.state.scale);
        const panelHeight = this.panel.offsetHeight || (this.state.collapsed ? 42 : Math.round(390 * this.state.scale));
        const safeArea = this.#measureSafeArea();

        const clamped = this.state.position
            ? clampPosition({
                x: this.state.position.x,
                y: this.state.position.y,
                panelWidth,
                panelHeight,
                viewportWidth,
                viewportHeight,
                margin: EDGE_MARGIN_PX,
                safeArea,
            })
            : computeInitialPosition({
                panelWidth,
                panelHeight,
                viewportWidth,
                viewportHeight,
                margin: EDGE_MARGIN_PX,
                gap: TOOLBAR_GAP_PX,
                safeArea,
                toolbar: this.#measureToolbar(),
            });

        this.panel.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
        return clamped;
    }

    #bindGlobalEvents() {
        const { signal } = this.abortController;

        window.addEventListener('resize', () => this.#reposition(), { signal });
        window.addEventListener('blur', () => this.releaseAll(), { signal });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.releaseAll();
        }, { signal });

        window.addEventListener('keydown', (ev) => {
            if (!this.state.keyboardShortcuts || !this.state.visible || this.state.collapsed) return;
            const code = resolveKeyboardShortcut(ev, { ignoreButtonsInside: this.panel });
            if (code === null) return;

            ev.preventDefault();
            ev.stopPropagation();

            const trackKey = ev.code || ev.key;
            if (ev.repeat) {
                if (REPEATABLE_KEYCODES.has(code)) {
                    this.#sendKey(INPUT_ACTION.DOWN, code, 1);
                }
                return;
            }
            if (this.activeKeyboardKeys.has(trackKey)) return;
            this.activeKeyboardKeys.set(trackKey, code);
            this.#vibrate();
            this.#sendKey(INPUT_ACTION.DOWN, code, 0);
        }, { signal, capture: true });

        window.addEventListener('keyup', (ev) => {
            const trackKey = ev.code || ev.key;
            const code = this.activeKeyboardKeys.get(trackKey);
            if (code === undefined) return;
            this.activeKeyboardKeys.delete(trackKey);
            ev.preventDefault();
            ev.stopPropagation();
            this.#sendKey(INPUT_ACTION.UP, code, 0);
        }, { signal, capture: true });
    }

    /**
     * @param {{ key: string | null, newValue?: unknown }} event
     */
    #onStorageChange(event) {
        if (this.destroyed) return;
        const { key, newValue } = event || {};

        if (key === null) {
            this.releaseAll();
            this.state = { ...DEFAULT_STATE };
            this.#applyVisualState();
            return;
        }

        switch (key) {
            case 'scale':
                this.state.scale = clampNumber(newValue, LIMITS.scaleMin, LIMITS.scaleMax, DEFAULT_STATE.scale);
                break;
            case 'opacity':
                this.state.opacity = clampNumber(newValue, LIMITS.opacityMin, LIMITS.opacityMax, DEFAULT_STATE.opacity);
                break;
            case 'haptics':
                this.state.haptics = Boolean(newValue);
                break;
            case 'keyboardShortcuts':
                this.state.keyboardShortcuts = Boolean(newValue);
                if (!this.state.keyboardShortcuts) this.#releaseKeyboardKeys();
                break;
            case 'extraKeys':
                this.state.extraKeys = Boolean(newValue);
                break;
            case 'numpad':
                this.state.numpad = Boolean(newValue);
                break;
            case 'touchpadHoldRepeat':
                this.state.touchpadHoldRepeat = Boolean(newValue);
                break;
            case 'mode':
                if (newValue === 'touchpad' || newValue === 'dpad') {
                    this.state.mode = newValue;
                    this.releaseAll();
                }
                break;
            case 'collapsed':
                this.state.collapsed = Boolean(newValue);
                if (this.state.collapsed) this.releaseAll();
                break;
            case 'visible':
                this.state.visible = Boolean(newValue);
                if (!this.state.visible) this.releaseAll();
                break;
            case 'position':
                this.state.position = sanitizePosition(newValue);
                break;
            default:
                return;
        }

        this.#applyVisualState();
    }

    #applyVisualState() {
        this.panel.style.setProperty('--tv-scale', String(this.state.scale));
        this.panel.style.setProperty('--tv-opacity', String(this.state.opacity));
        this.panel.hidden = !this.state.visible;
        this.panel.classList.toggle('is-collapsed', this.state.collapsed);
        this.panel.dataset.mode = this.state.mode;

        const isTouchpad = this.state.mode === 'touchpad';
        this.crossEl.hidden = isTouchpad;
        this.touchpadEl.hidden = !isTouchpad;
        this.dpadModeBtn.classList.toggle('is-active', !isTouchpad);
        this.dpadModeBtn.setAttribute('aria-pressed', String(!isTouchpad));
        this.touchpadModeBtn.classList.toggle('is-active', isTouchpad);
        this.touchpadModeBtn.setAttribute('aria-pressed', String(isTouchpad));

        this.kbToggleBtn.classList.toggle('is-active', this.state.keyboardShortcuts);
        this.kbToggleBtn.setAttribute('aria-pressed', String(this.state.keyboardShortcuts));

        this.collapseBtn.setAttribute('aria-expanded', String(!this.state.collapsed));
        this.collapseBtn.setAttribute('aria-label', this.state.collapsed ? this.t('expand') : this.t('collapse'));
        this.collapseBtn.title = this.state.collapsed ? this.t('expand') : this.t('collapse');
        this.collapseBtn.replaceChildren(
            createIcon(this.state.collapsed ? 'chevronDown' : 'chevronUp', 'scrmux-tv-remote-icon-sm')
        );

        this.numpadEl.hidden = !this.state.numpad;
        this.numpadToggleBtn.setAttribute('aria-expanded', String(this.state.numpad));
        this.numpadToggleIcon.remove();
        this.numpadToggleIcon = createIcon(
            this.state.numpad ? 'chevronUp' : 'chevronDown',
            'scrmux-tv-remote-icon-sm'
        );
        this.numpadToggleBtn.appendChild(this.numpadToggleIcon);

        this.extraEl.hidden = !this.state.extraKeys;
        this.extraToggleBtn.setAttribute('aria-expanded', String(this.state.extraKeys));
        this.extraToggleIcon.remove();
        this.extraToggleIcon = createIcon(
            this.state.extraKeys ? 'chevronUp' : 'chevronDown',
            'scrmux-tv-remote-icon-sm'
        );
        this.extraToggleBtn.appendChild(this.extraToggleIcon);

        this.#syncToolbarButton();
        if (this.state.visible) {
            this.#reposition();
            if (!this.state.position) {
                this.#scheduleReposition();
            }
        }
    }

    #syncToolbarButton() {
        if (!this.toggleBtn) return;
        this.toggleBtn.classList.toggle('is-active', this.state.visible);
        this.toggleBtn.classList.toggle('active', this.state.visible);
        this.toggleBtn.setAttribute('aria-pressed', String(this.state.visible));
    }

    /**
     * @param {HTMLElement | null | undefined} btn
     */
    attachToggleButton(btn) {
        this.toggleBtn = btn || null;
        this.#syncToolbarButton();
    }

    show() {
        if (this.destroyed || this.state.visible) return;
        this.state.visible = true;
        this.#persist('visible', true);
        this.#applyVisualState();
    }

    hide() {
        if (!this.state.visible) return;
        this.releaseAll();
        this.state.visible = false;
        this.#persist('visible', false);
        this.#applyVisualState();
    }

    toggle() {
        if (this.state.visible) {
            this.hide();
        } else {
            this.show();
        }
    }

    /**
     * @param {boolean} collapsed
     */
    setCollapsed(collapsed) {
        const next = Boolean(collapsed);
        if (this.state.collapsed === next) return;
        if (next) this.releaseAll();
        this.state.collapsed = next;
        this.#persist('collapsed', next);
        this.#applyVisualState();
    }

    /**
     * @param {RemoteMode} mode
     */
    setMode(mode) {
        if (mode !== 'dpad' && mode !== 'touchpad') return;
        if (this.state.mode === mode) return;
        this.releaseAll();
        this.state.mode = mode;
        this.#persist('mode', mode);
        this.#applyVisualState();
    }

    /**
     * @param {boolean} expanded
     */
    setExtraKeys(expanded) {
        const next = Boolean(expanded);
        if (this.state.extraKeys === next) return;
        this.state.extraKeys = next;
        this.#persist('extraKeys', next);
        this.#applyVisualState();
    }

    /**
     * @param {boolean} expanded
     */
    setNumpad(expanded) {
        const next = Boolean(expanded);
        if (this.state.numpad === next) return;
        this.state.numpad = next;
        this.#persist('numpad', next);
        this.#applyVisualState();
    }

    /**
     * @param {boolean} enabled
     */
    setKeyboardShortcuts(enabled) {
        const next = Boolean(enabled);
        if (this.state.keyboardShortcuts === next) return;
        this.state.keyboardShortcuts = next;
        if (!next) this.#releaseKeyboardKeys();
        this.#persist('keyboardShortcuts', next);
        this.#applyVisualState();
        this.ctx.ui?.toast?.(next ? this.t('shortcuts_on') : this.t('shortcuts_off'), 1600);
    }

    #releaseKeyboardKeys() {
        for (const code of Array.from(this.activeKeyboardKeys.values())) {
            this.#sendKey(INPUT_ACTION.UP, code, 0);
        }
        this.activeKeyboardKeys.clear();
    }

    /** Release all held buttons, touchpad gestures, keyboard shortcuts, and timers. */
    releaseAll() {
        for (const pointerId of Array.from(this.activePointers.keys())) {
            this.#releasePointer(pointerId);
        }
        if (this.touchpadGesture) {
            this.#endTouchpadGesture(true);
        }
        this.#releaseKeyboardKeys();
    }

    destroy() {
        if (this.destroyed) return;
        this.releaseAll();
        this.destroyed = true;
        for (const timer of this.pendingTimers) {
            clearTimeout(timer);
        }
        this.pendingTimers.clear();
        if (this.pendingRaf !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.pendingRaf);
            this.pendingRaf = null;
        }
        this.unsubStorage?.();
        this.abortController.abort();
        if (this.toggleBtn) {
            this.toggleBtn.classList.remove('is-active', 'active');
            this.toggleBtn.setAttribute('aria-pressed', 'false');
            this.toggleBtn = null;
        }
        this.panel.remove();
        this.safeProbe.remove();
    }
}
