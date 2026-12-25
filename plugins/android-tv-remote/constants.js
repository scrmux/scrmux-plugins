// plugins/android-tv-remote/constants.js

/**
 * Android KeyEvent codes used by the TV remote.
 * @see https://developer.android.com/reference/android/view/KeyEvent
 */
export const KEYCODES = Object.freeze({
    HOME: 3,
    BACK: 4,
    NUM_0: 7,
    NUM_1: 8,
    NUM_2: 9,
    NUM_3: 10,
    NUM_4: 11,
    NUM_5: 12,
    NUM_6: 13,
    NUM_7: 14,
    NUM_8: 15,
    NUM_9: 16,
    UP: 19,
    DOWN: 20,
    LEFT: 21,
    RIGHT: 22,
    OK: 23,
    VOL_UP: 24,
    VOL_DOWN: 25,
    POWER: 26,
    ENTER: 66,
    DEL: 67,
    MENU: 82,
    SEARCH: 84,
    PLAY_PAUSE: 85,
    REWIND: 89,
    FAST_FORWARD: 90,
    MUTE: 164,
    CH_UP: 166,
    CH_DOWN: 167,
});

/**
 * Keycodes that auto-repeat while held down.
 * @type {ReadonlySet<number>}
 */
export const REPEATABLE_KEYCODES = new Set([
    KEYCODES.UP,
    KEYCODES.DOWN,
    KEYCODES.LEFT,
    KEYCODES.RIGHT,
    KEYCODES.VOL_UP,
    KEYCODES.VOL_DOWN,
    KEYCODES.CH_UP,
    KEYCODES.CH_DOWN,
    KEYCODES.REWIND,
    KEYCODES.FAST_FORWARD,
]);

export const REPEAT_DELAY_MS = 350;
export const REPEAT_INTERVAL_MS = 90;
export const SWIPE_THRESHOLD_PX = 24;
export const SWIPE_HOLD_THRESHOLD_PX = 36;
export const EDGE_MARGIN_PX = 10;
export const TOOLBAR_GAP_PX = 12;
export const HAPTIC_DURATION_MS = 10;

export const LIMITS = Object.freeze({
    scaleMin: 0.7,
    scaleMax: 1.5,
    opacityMin: 0.35,
    opacityMax: 1,
});

/**
 * @typedef {'dpad' | 'touchpad'} RemoteMode
 * @typedef {'up' | 'down' | 'left' | 'right'} CardinalDirection
 * @typedef {{ x: number, y: number }} PanelPosition
 * @typedef {{
 *   visible: boolean,
 *   collapsed: boolean,
 *   mode: RemoteMode,
 *   extraKeys: boolean,
 *   numpad: boolean,
 *   opacity: number,
 *   scale: number,
 *   haptics: boolean,
 *   keyboardShortcuts: boolean,
 *   touchpadHoldRepeat: boolean,
 *   position: PanelPosition | null,
 * }} RemoteState
 */

/** @type {Readonly<RemoteState>} */
export const DEFAULT_STATE = Object.freeze({
    visible: false,
    collapsed: false,
    mode: 'dpad',
    extraKeys: false,
    numpad: false,
    opacity: 0.92,
    scale: 1,
    haptics: true,
    keyboardShortcuts: false,
    touchpadHoldRepeat: true,
    position: null,
});

/** @type {Readonly<Record<CardinalDirection, number>>} */
export const DIRECTION_TO_KEYCODE = Object.freeze({
    up: KEYCODES.UP,
    down: KEYCODES.DOWN,
    left: KEYCODES.LEFT,
    right: KEYCODES.RIGHT,
});

/** @type {Readonly<Record<string, number>>} */
export const KEYBOARD_KEY_TO_KEYCODE = Object.freeze({
    ArrowUp: KEYCODES.UP,
    ArrowDown: KEYCODES.DOWN,
    ArrowLeft: KEYCODES.LEFT,
    ArrowRight: KEYCODES.RIGHT,
    Enter: KEYCODES.OK,
    ' ': KEYCODES.OK,
    Spacebar: KEYCODES.OK,
    Escape: KEYCODES.BACK,
    Backspace: KEYCODES.BACK,
    '+': KEYCODES.VOL_UP,
    '=': KEYCODES.VOL_UP,
    '-': KEYCODES.VOL_DOWN,
    _: KEYCODES.VOL_DOWN,
    PageUp: KEYCODES.CH_UP,
    PageDown: KEYCODES.CH_DOWN,
    '0': KEYCODES.NUM_0,
    '1': KEYCODES.NUM_1,
    '2': KEYCODES.NUM_2,
    '3': KEYCODES.NUM_3,
    '4': KEYCODES.NUM_4,
    '5': KEYCODES.NUM_5,
    '6': KEYCODES.NUM_6,
    '7': KEYCODES.NUM_7,
    '8': KEYCODES.NUM_8,
    '9': KEYCODES.NUM_9,
});

/**
 * Clamp a numeric value into [min, max], falling back when non-finite.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

/**
 * Sanitize a persisted panel position object.
 * @param {unknown} raw
 * @returns {PanelPosition | null}
 */
export function sanitizePosition(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rec = /** @type {{ x?: unknown, y?: unknown }} */ (raw);
    const x = Number(rec.x);
    const y = Number(rec.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Clamp panel coordinates within the viewport honoring safe-area insets.
 * @param {{
 *   x: number,
 *   y: number,
 *   panelWidth: number,
 *   panelHeight: number,
 *   viewportWidth: number,
 *   viewportHeight: number,
 *   margin?: number,
 *   safeArea?: { top?: number, right?: number, bottom?: number, left?: number },
 * }} opts
 * @returns {PanelPosition}
 */
export function clampPosition({
    x,
    y,
    panelWidth,
    panelHeight,
    viewportWidth,
    viewportHeight,
    margin = EDGE_MARGIN_PX,
    safeArea = {},
}) {
    const minX = Math.max(margin, Number(safeArea.left) || 0);
    const minY = Math.max(margin, Number(safeArea.top) || 0);
    const rightInset = Math.max(margin, Number(safeArea.right) || 0);
    const bottomInset = Math.max(margin, Number(safeArea.bottom) || 0);

    const maxX = Math.max(minX, viewportWidth - panelWidth - rightInset);
    const maxY = Math.max(minY, viewportHeight - panelHeight - bottomInset);

    return {
        x: Math.round(Math.min(maxX, Math.max(minX, x))),
        y: Math.round(Math.min(maxY, Math.max(minY, y))),
    };
}

/**
 * Compute default panel coordinates avoiding scrmux's floating toolbar when present.
 * Falls back to safe-area bottom-right when no toolbar rect is available.
 * @param {{
 *   panelWidth: number,
 *   panelHeight: number,
 *   viewportWidth: number,
 *   viewportHeight: number,
 *   margin?: number,
 *   gap?: number,
 *   safeArea?: { top?: number, right?: number, bottom?: number, left?: number },
 *   toolbar?: {
 *     rect: { left: number, top: number, right: number, bottom: number, width?: number, height?: number },
 *     anchor?: string | null,
 *   } | null,
 * }} opts
 * @returns {PanelPosition}
 */
export function computeInitialPosition({
    panelWidth,
    panelHeight,
    viewportWidth,
    viewportHeight,
    margin = EDGE_MARGIN_PX,
    gap = TOOLBAR_GAP_PX,
    safeArea = {},
    toolbar = null,
}) {
    const rightInset = Math.max(margin + 4, Number(safeArea.right) || 0);
    const bottomInset = Math.max(margin + 8, Number(safeArea.bottom) || 0);

    let x = viewportWidth - panelWidth - rightInset;
    let y = viewportHeight - panelHeight - bottomInset;

    const rect = toolbar?.rect;
    if (rect) {
        const tbWidth = typeof rect.width === 'number' ? rect.width : rect.right - rect.left;
        const tbHeight = typeof rect.height === 'number' ? rect.height : rect.bottom - rect.top;
        if (tbWidth > 0 && tbHeight > 0) {
            const rawAnchor = typeof toolbar.anchor === 'string' ? toolbar.anchor.trim().toLowerCase() : '';
            /** @type {'right' | 'left' | 'top' | 'bottom'} */
            let anchor;
            if (rawAnchor === 'right' || rawAnchor === 'left' || rawAnchor === 'top' || rawAnchor === 'bottom') {
                anchor = rawAnchor;
            } else if (tbHeight >= tbWidth) {
                anchor = (rect.left + rect.right) / 2 >= viewportWidth / 2 ? 'right' : 'left';
            } else {
                anchor = (rect.top + rect.bottom) / 2 >= viewportHeight / 2 ? 'bottom' : 'top';
            }

            if (anchor === 'right') {
                x = rect.left - panelWidth - gap;
            } else if (anchor === 'left') {
                x = rect.right + gap;
            } else if (anchor === 'bottom') {
                y = rect.top - panelHeight - gap;
            } else if (anchor === 'top') {
                y = rect.bottom + gap;
            }
        }
    }

    return clampPosition({
        x,
        y,
        panelWidth,
        panelHeight,
        viewportWidth,
        viewportHeight,
        margin,
        safeArea,
    });
}

/**
 * Detect the dominant cardinal swipe direction if movement exceeds threshold.
 * @param {number} dx
 * @param {number} dy
 * @param {number} [threshold]
 * @returns {CardinalDirection | null}
 */
export function detectSwipeDirection(dx, dy, threshold = SWIPE_THRESHOLD_PX) {
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (Math.max(absX, absY) < threshold) return null;
    if (absX >= absY) {
        return dx >= 0 ? 'right' : 'left';
    }
    return dy >= 0 ? 'down' : 'up';
}

/**
 * Return true when an event target is an editable field where global shortcuts must be ignored.
 * @param {EventTarget | null | undefined} target
 * @returns {boolean}
 */
export function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const el = /** @type {{ tagName?: unknown, isContentEditable?: unknown, getAttribute?: (name: string) => string | null, closest?: (selector: string) => unknown }} */ (target);

    if (el.isContentEditable === true) return true;

    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;

    if (typeof el.getAttribute === 'function') {
        const contentEditable = el.getAttribute('contenteditable');
        if (contentEditable === '' || contentEditable === 'true' || contentEditable === 'plaintext-only') {
            return true;
        }
    }

    if (typeof el.closest === 'function') {
        if (el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) {
            return true;
        }
    }

    return false;
}

/**
 * Map a keyboard event to an Android TV keycode, honoring editable-target and modifier guards.
 * @param {Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target'>} event
 * @param {{ ignoreButtonsInside?: { contains?: (node: unknown) => boolean } | null }} [options]
 * @returns {number | null}
 */
export function resolveKeyboardShortcut(event, options = {}) {
    if (!event) return null;
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (isEditableTarget(event.target)) return null;

    // Avoid double-firing Enter/Space when a remote panel button has native focus.
    if (
        (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') &&
        event.target &&
        typeof event.target === 'object'
    ) {
        const el = /** @type {{ tagName?: unknown }} */ (event.target);
        const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
        if (tag === 'BUTTON' && options.ignoreButtonsInside?.contains?.(event.target)) {
            return null;
        }
    }

    const mapped = KEYBOARD_KEY_TO_KEYCODE[event.key];
    return typeof mapped === 'number' ? mapped : null;
}
