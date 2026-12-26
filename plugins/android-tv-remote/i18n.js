// plugins/android-tv-remote/i18n.js

/**
 * @typedef {'en' | 'es'} PluginLang
 * @typedef {(key: string, params?: Record<string, string | number>) => string} TranslateFn
 */

/** @type {Readonly<Record<string, Readonly<Record<PluginLang, string>>>>} */
const DICTIONARY = Object.freeze({
    title: {
        en: 'TV Remote',
        es: 'Control TV',
    },
    region_label: {
        en: 'Android TV Remote Control',
        es: 'Control Remoto Android TV',
    },
    toolbar_title: {
        en: 'Android TV Remote',
        es: 'Control Android TV',
    },
    mode_dpad: {
        en: 'D-Pad',
        es: 'Cruceta',
    },
    mode_touchpad: {
        en: 'Touchpad',
        es: 'Táctil',
    },
    switch_to_touchpad: {
        en: 'Switch to Touchpad mode',
        es: 'Cambiar a modo táctil',
    },
    switch_to_dpad: {
        en: 'Switch to D-Pad mode',
        es: 'Cambiar a modo cruceta',
    },
    toggle_keyboard: {
        en: 'Toggle physical keyboard shortcuts',
        es: 'Activar o desactivar atajos de teclado',
    },
    collapse: {
        en: 'Collapse TV Remote',
        es: 'Contraer control TV',
    },
    expand: {
        en: 'Expand TV Remote',
        es: 'Expandir control TV',
    },
    hide: {
        en: 'Hide TV Remote',
        es: 'Ocultar control TV',
    },
    drag_hint: {
        en: 'Drag to move remote',
        es: 'Arrastra para mover el control',
    },
    dpad_up: {
        en: 'D-Pad Up',
        es: 'Arriba',
    },
    dpad_down: {
        en: 'D-Pad Down',
        es: 'Abajo',
    },
    dpad_left: {
        en: 'D-Pad Left',
        es: 'Izquierda',
    },
    dpad_right: {
        en: 'D-Pad Right',
        es: 'Derecha',
    },
    dpad_ok: {
        en: 'D-Pad Center / OK',
        es: 'Aceptar / OK',
    },
    ok_short: {
        en: 'OK',
        es: 'OK',
    },
    touchpad_aria: {
        en: 'Touchpad: swipe to navigate, tap for OK',
        es: 'Panel táctil: desliza para navegar, toca para OK',
    },
    touchpad_hint: {
        en: 'Swipe to move · Tap OK',
        es: 'Desliza · Toca OK',
    },
    back: {
        en: 'Back',
        es: 'Atrás',
    },
    home: {
        en: 'Home',
        es: 'Inicio',
    },
    menu: {
        en: 'Menu / Options',
        es: 'Menú / Opciones',
    },
    play_pause: {
        en: 'Play / Pause',
        es: 'Reproducir / Pausar',
    },
    vol_down: {
        en: 'Volume Down',
        es: 'Bajar volumen',
    },
    vol_up: {
        en: 'Volume Up',
        es: 'Subir volumen',
    },
    extra_keys: {
        en: 'More',
        es: 'Más',
    },
    extra_keys_aria: {
        en: 'Toggle extra TV keys',
        es: 'Mostrar u ocultar teclas extra',
    },
    numpad_toggle: {
        en: '123',
        es: '123',
    },
    numpad_aria: {
        en: 'Toggle numeric keypad (0-9)',
        es: 'Mostrar u ocultar teclado numérico (0-9)',
    },
    numpad_digit: {
        en: 'Digit {digit}',
        es: 'Dígito {digit}',
    },
    numpad_del: {
        en: 'Delete / Clear digit',
        es: 'Borrar dígito',
    },
    numpad_enter: {
        en: 'Enter / Confirm channel',
        es: 'Confirmar canal / Enter',
    },
    ch_up: {
        en: 'Channel Up',
        es: 'Canal siguiente',
    },
    ch_down: {
        en: 'Channel Down',
        es: 'Canal anterior',
    },
    ch_up_label: {
        en: 'CH+',
        es: 'CH+',
    },
    ch_down_label: {
        en: 'CH−',
        es: 'CH−',
    },
    mute: {
        en: 'Mute',
        es: 'Silenciar',
    },
    rewind: {
        en: 'Rewind',
        es: 'Retroceder',
    },
    fast_forward: {
        en: 'Fast Forward',
        es: 'Avanzar',
    },
    search: {
        en: 'Search',
        es: 'Buscar',
    },
    power: {
        en: 'Power',
        es: 'Encendido',
    },
    shortcuts_on: {
        en: 'Keyboard shortcuts enabled',
        es: 'Atajos de teclado activados',
    },
    shortcuts_off: {
        en: 'Keyboard shortcuts disabled',
        es: 'Atajos de teclado desactivados',
    },
});

/**
 * Normalize a host or browser language tag into a supported plugin locale.
 * @param {string | undefined | null} rawLang
 * @returns {PluginLang}
 */
export function normalizeLang(rawLang) {
    const code = String(rawLang || '').trim().toLowerCase();
    if (code.startsWith('es')) return 'es';
    return 'en';
}

/**
 * Create a translator backed by `ctx.i18n.getLang()` with safe browser fallback.
 * @param {{ getLang?: () => string, t?: (key: string, paramsOrFallback?: Record<string, unknown> | string, fallback?: string) => string } | null | undefined} hostI18n
 * @returns {TranslateFn}
 */
export function createTranslator(hostI18n) {
    return (key, params) => {
        const rawLang =
            typeof hostI18n?.getLang === 'function'
                ? hostI18n.getLang()
                : (typeof navigator !== 'undefined' ? navigator.language : 'en');
        const lang = normalizeLang(rawLang);
        const entry = DICTIONARY[key];
        let text = entry ? (entry[lang] ?? entry.en) : key;
        if (params && typeof params === 'object') {
            text = text.replace(/\{(\w+)\}/g, (_, name) =>
                Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
            );
        }
        return text;
    };
}
