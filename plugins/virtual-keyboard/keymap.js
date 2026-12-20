// keymap.js

export const MOD_MASK = Object.freeze({
    SHIFT: 1 << 0,
    CTRL: 1 << 1,
    ALT: 1 << 2,
    META: 1 << 3,
});


/**
 * @param {string} code
 * @param {string} key
 * @param {number} keyCode
 * @param {{
 *   shiftKey?: string,
 *   label?: string,
 *   shiftLabel?: string | null,
 *   width?: number,
 *   fn?: boolean,
 *   modifier?: 'shift' | 'ctrl' | 'alt' | 'meta' | null,
 *   toggle?: 'caps' | 'num' | null,
 *   location?: number,
 * }} [opts]
 */
const k = (code, key, keyCode, opts = {}) =>
    Object.freeze({
        code,
        key,
        keyCode,
        shiftKey: opts.shiftKey ?? key,
        label: opts.label ?? key,
        shiftLabel: opts.shiftLabel ?? opts.shiftKey ?? null,
        width: opts.width ?? 1,
        fn: Boolean(opts.fn),
        modifier: opts.modifier ?? null, // 'shift' | 'ctrl' | 'alt' | 'meta'
        toggle: opts.toggle ?? null,     // 'caps' | 'num'
        location: opts.location ?? 0,
    });

const letter = (ch) =>
    k(`Key${ch.toUpperCase()}`, ch.toLowerCase(), ch.toUpperCase().charCodeAt(0), {
        shiftKey: ch.toUpperCase(),
        label: ch.toLowerCase(),
        shiftLabel: ch.toUpperCase(),
    });

export const KEYBOARD_LAYOUTS = Object.freeze({
    main: Object.freeze([
        // Row 1 (15.5u)
        [
            k('Escape', 'Escape', 27, { label: 'Esc', fn: true }),
            k('Backquote', '`', 192, { shiftKey: '~', label: '`', shiftLabel: '~' }),
            k('Digit1', '1', 49, { shiftKey: '!', shiftLabel: '!' }),
            k('Digit2', '2', 50, { shiftKey: '@', shiftLabel: '@' }),
            k('Digit3', '3', 51, { shiftKey: '#', shiftLabel: '#' }),
            k('Digit4', '4', 52, { shiftKey: '$', shiftLabel: '$' }),
            k('Digit5', '5', 53, { shiftKey: '%', shiftLabel: '%' }),
            k('Digit6', '6', 54, { shiftKey: '^', shiftLabel: '^' }),
            k('Digit7', '7', 55, { shiftKey: '&', shiftLabel: '&' }),
            k('Digit8', '8', 56, { shiftKey: '*', shiftLabel: '*' }),
            k('Digit9', '9', 57, { shiftKey: '(', shiftLabel: '(' }),
            k('Digit0', '0', 48, { shiftKey: ')', shiftLabel: ')' }),
            k('Minus', '-', 189, { shiftKey: '_', shiftLabel: '_' }),
            k('Equal', '=', 187, { shiftKey: '+', shiftLabel: '+' }),
            k('Backspace', 'Backspace', 8, { label: '⌫', width: 1.5, fn: true }),
        ],
        // Row 2 (15.5u)
        [
            k('Tab', 'Tab', 9, { label: 'Tab', width: 1.5, fn: true }),
            letter('q'), letter('w'), letter('e'), letter('r'), letter('t'),
            letter('y'), letter('u'), letter('i'), letter('o'), letter('p'),
            k('BracketLeft', '[', 219, { shiftKey: '{', shiftLabel: '{' }),
            k('BracketRight', ']', 221, { shiftKey: '}', shiftLabel: '}' }),
            k('Backslash', '\\', 220, { shiftKey: '|', shiftLabel: '|' }),
            k('Delete', 'Delete', 46, { label: 'Del', fn: true }),
        ],
        // Row 3 (15.5u)
        [
            k('CapsLock', 'CapsLock', 20, { label: 'Caps', width: 1.75, fn: true, toggle: 'caps' }),
            letter('a'), letter('s'), letter('d'), letter('f'), letter('g'),
            letter('h'), letter('j'), letter('k'), letter('l'),
            k('Semicolon', ';', 186, { shiftKey: ':', shiftLabel: ':' }),
            k('Quote', "'", 222, { shiftKey: '"', shiftLabel: '"' }),
            k('Enter', 'Enter', 13, { label: '↵', width: 1.75, fn: true }),
            k('PageUp', 'PageUp', 33, { label: 'PgU', fn: true }),
        ],
        // Row 4 (15.5u)
        [
            k('ShiftLeft', 'Shift', 16, { label: '⇧ Shift', width: 2.25, fn: true, modifier: 'shift', location: 1 }),
            letter('z'), letter('x'), letter('c'), letter('v'), letter('b'), letter('n'), letter('m'),
            k('Comma', ',', 188, { shiftKey: '<', shiftLabel: '<' }),
            k('Period', '.', 190, { shiftKey: '>', shiftLabel: '>' }),
            k('Slash', '/', 191, { shiftKey: '?', shiftLabel: '?' }),
            k('ShiftRight', 'Shift', 16, { label: '⇧', width: 1.25, fn: true, modifier: 'shift', location: 2 }),
            k('ArrowUp', 'ArrowUp', 38, { label: '↑', fn: true }),
            k('PageDown', 'PageDown', 34, { label: 'PgD', fn: true }),
        ],
        // Row 5 (15.5u)
        [
            k('ControlLeft', 'Control', 17, { label: 'Ctrl', width: 1.25, fn: true, modifier: 'ctrl', location: 1 }),
            k('MetaLeft', 'Meta', 91, { label: 'Win', width: 1.25, fn: true, modifier: 'meta', location: 1 }),
            k('AltLeft', 'Alt', 18, { label: 'Alt', width: 1.25, fn: true, modifier: 'alt', location: 1 }),
            k('Space', ' ', 32, { label: 'Space', width: 6.25 }),
            k('AltRight', 'Alt', 18, { label: 'Alt', width: 1.25, fn: true, modifier: 'alt', location: 2 }),
            k('ControlRight', 'Control', 17, { label: 'Ctrl', width: 1.25, fn: true, modifier: 'ctrl', location: 2 }),
            k('ArrowLeft', 'ArrowLeft', 37, { label: '←', fn: true }),
            k('ArrowDown', 'ArrowDown', 40, { label: '↓', fn: true }),
            k('ArrowRight', 'ArrowRight', 39, { label: '→', fn: true }),
        ],
    ]),

    fn: Object.freeze([
        // Row 1 (13u)
        [
            k('Escape', 'Escape', 27, { label: 'Esc', fn: true }),
            ...Array.from({ length: 12 }, (_, idx) =>
                k(`F${idx + 1}`, `F${idx + 1}`, 112 + idx, { label: `F${idx + 1}`, fn: true })
            ),
        ],
        // Row 2 (13u)
        [
            k('PrintScreen', 'PrintScreen', 44, { label: 'PrtSc', width: 1.5, fn: true }),
            k('ScrollLock', 'ScrollLock', 145, { label: 'ScrLk', width: 1.5, fn: true }),
            k('Pause', 'Pause', 19, { label: 'Pause', width: 1.5, fn: true }),
            k('Insert', 'Insert', 45, { label: 'Ins', width: 1.5, fn: true }),
            k('Home', 'Home', 36, { label: 'Home', width: 1.5, fn: true }),
            k('PageUp', 'PageUp', 33, { label: 'PgUp', width: 1.5, fn: true }),
            k('Tab', 'Tab', 9, { label: 'Tab', width: 2, fn: true }),
            k('Backspace', 'Backspace', 8, { label: '⌫ Backspace', width: 2, fn: true }),
        ],
        // Row 3 (13u)
        [
            k('Delete', 'Delete', 46, { label: 'Delete', width: 2, fn: true }),
            k('End', 'End', 35, { label: 'End', width: 2, fn: true }),
            k('PageDown', 'PageDown', 34, { label: 'PgDn', width: 2, fn: true }),
            k('ContextMenu', 'ContextMenu', 93, { label: 'Menu', width: 2, fn: true }),
            k('ArrowUp', 'ArrowUp', 38, { label: '↑', width: 1.5, fn: true }),
            k('Enter', 'Enter', 13, { label: '↵ Enter', width: 3.5, fn: true }),
        ],
        // Row 4 (13u)
        [
            k('ControlLeft', 'Control', 17, { label: 'Ctrl', width: 1.75, fn: true, modifier: 'ctrl', location: 1 }),
            k('MetaLeft', 'Meta', 91, { label: 'Win', width: 1.75, fn: true, modifier: 'meta', location: 1 }),
            k('AltLeft', 'Alt', 18, { label: 'Alt', width: 1.75, fn: true, modifier: 'alt', location: 1 }),
            k('ShiftLeft', 'Shift', 16, { label: '⇧ Shift', width: 1.75, fn: true, modifier: 'shift', location: 1 }),
            k('Space', ' ', 32, { label: 'Space', width: 1.5 }),
            k('ArrowLeft', 'ArrowLeft', 37, { label: '←', width: 1.5, fn: true }),
            k('ArrowDown', 'ArrowDown', 40, { label: '↓', width: 1.5, fn: true }),
            k('ArrowRight', 'ArrowRight', 39, { label: '→', width: 1.5, fn: true }),
        ],
    ]),

    numpad: Object.freeze([
        // Row 1 (5u)
        [
            k('NumLock', 'NumLock', 144, { label: 'Num', fn: true, toggle: 'num' }),
            k('NumpadDivide', '/', 111, { label: '/', fn: true, location: 3 }),
            k('NumpadMultiply', '*', 106, { label: '*', fn: true, location: 3 }),
            k('NumpadSubtract', '-', 109, { label: '-', fn: true, location: 3 }),
            k('Backspace', 'Backspace', 8, { label: '⌫', fn: true }),
        ],
        // Row 2 (5u)
        [
            k('Numpad7', '7', 103, { location: 3 }),
            k('Numpad8', '8', 104, { location: 3 }),
            k('Numpad9', '9', 105, { location: 3 }),
            k('NumpadAdd', '+', 107, { label: '+', fn: true, location: 3 }),
            k('Home', 'Home', 36, { label: 'Home', fn: true }),
        ],
        // Row 3 (5u)
        [
            k('Numpad4', '4', 100, { location: 3 }),
            k('Numpad5', '5', 101, { location: 3 }),
            k('Numpad6', '6', 102, { location: 3 }),
            k('Tab', 'Tab', 9, { label: 'Tab', fn: true }),
            k('ArrowUp', 'ArrowUp', 38, { label: '↑', fn: true }),
        ],
        // Row 4 (5u)
        [
            k('Numpad1', '1', 97, { location: 3 }),
            k('Numpad2', '2', 98, { location: 3 }),
            k('Numpad3', '3', 99, { location: 3 }),
            k('ArrowLeft', 'ArrowLeft', 37, { label: '←', fn: true }),
            k('ArrowDown', 'ArrowDown', 40, { label: '↓', fn: true }),
        ],
        // Row 5 (5u)
        [
            k('Numpad0', '0', 96, { width: 2, location: 3 }),
            k('NumpadDecimal', '.', 110, { location: 3 }),
            k('NumpadEnter', 'Enter', 13, { label: '↵', fn: true, location: 3 }),
            k('ArrowRight', 'ArrowRight', 39, { label: '→', fn: true }),
        ],
    ]),
});

export function isLetterKey(keyDef) {
    return keyDef.code.startsWith('Key') && keyDef.key.length === 1;
}

export function resolveEffectiveKey(keyDef, { shift, caps }) {
    if (isLetterKey(keyDef)) {
        return shift !== caps ? keyDef.shiftKey : keyDef.key;
    }
    return shift ? keyDef.shiftKey : keyDef.key;
}

export function resolveDisplayLabel(keyDef, { shift, caps }) {
    if (isLetterKey(keyDef)) {
        return shift !== caps ? (keyDef.shiftLabel || keyDef.shiftKey) : keyDef.label;
    }
    if (shift && keyDef.shiftLabel) {
        return keyDef.shiftLabel;
    }
    return keyDef.label;
}