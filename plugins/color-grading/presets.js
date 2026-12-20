// plugins/color-grading/presets.js

/**
 * @typedef {'normal' | 'night_care' | 'limited_rgb' | 'shadow_boost' | 'invert_read' | 'paper_mono' | 'custom'} PresetId
 * @typedef {'normal' | 'night_care' | 'limited_rgb' | 'shadow_boost' | 'invert_read' | 'paper_mono'} BuiltinPresetId
 *
 * @typedef {Object} ColorParams
 * @property {number} brightness
 * @property {number} contrast
 * @property {number} saturate
 * @property {number} warmth
 * @property {number} sepia
 * @property {boolean} grayscale
 * @property {boolean} invert
 *
 * @typedef {Object} ColorPresetItem
 * @property {BuiltinPresetId} id
 * @property {string} labelKey
 * @property {Readonly<ColorParams>} params
 */

/** @type {Readonly<ColorParams>} */
export const DEFAULT_PARAMS = Object.freeze({
    brightness: 1,
    contrast: 1,
    saturate: 1,
    warmth: 0,
    sepia: 0,
    grayscale: false,
    invert: false,
});

/** @type {ReadonlyArray<ColorPresetItem>} */
export const COLOR_PRESETS = Object.freeze([
    {
        id: 'normal',
        labelKey: 'preset_normal',
        params: DEFAULT_PARAMS,
    },
    {
        id: 'night_care',
        labelKey: 'preset_night_care',
        params: Object.freeze({
            brightness: 0.86,
            contrast: 0.96,
            saturate: 0.9,
            warmth: 0.28,
            sepia: 0.12,
            grayscale: false,
            invert: false,
        }),
    },
    {
        id: 'limited_rgb',
        labelKey: 'preset_limited_rgb',
        params: Object.freeze({
            brightness: 0.94,
            contrast: 1.18,
            saturate: 1.14,
            warmth: 0,
            sepia: 0,
            grayscale: false,
            invert: false,
        }),
    },
    {
        id: 'shadow_boost',
        labelKey: 'preset_shadow_boost',
        params: Object.freeze({
            brightness: 1.28,
            contrast: 1.12,
            saturate: 1.06,
            warmth: 0,
            sepia: 0,
            grayscale: false,
            invert: false,
        }),
    },
    {
        id: 'invert_read',
        labelKey: 'preset_invert_read',
        params: Object.freeze({
            brightness: 0.9,
            contrast: 0.95,
            saturate: 0.85,
            warmth: 0.12,
            sepia: 0,
            grayscale: false,
            invert: true,
        }),
    },
    {
        id: 'paper_mono',
        labelKey: 'preset_paper_mono',
        params: Object.freeze({
            brightness: 0.92,
            contrast: 1.18,
            saturate: 1,
            warmth: 0.1,
            sepia: 0.08,
            grayscale: true,
            invert: false,
        }),
    },
]);

/** @type {Readonly<Record<'brightness' | 'contrast' | 'saturate' | 'warmth' | 'sepia', { min: number, max: number, step: number }>>} */
export const PARAM_LIMITS = Object.freeze({
    brightness: { min: 0.3, max: 1.8, step: 0.01 },
    contrast: { min: 0.5, max: 2.0, step: 0.01 },
    saturate: { min: 0, max: 2.2, step: 0.01 },
    warmth: { min: 0, max: 0.65, step: 0.01 },
    sepia: { min: 0, max: 1, step: 0.01 },
});

/**
 * @param {any} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function clampFloat(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.min(max, Math.max(min, n));
    return Math.round(clamped * 100) / 100;
}

/**
 * @param {any} raw
 * @returns {PresetId}
 */
export function parsePresetId(raw) {
    if (
        raw === 'normal' ||
        raw === 'night_care' ||
        raw === 'limited_rgb' ||
        raw === 'shadow_boost' ||
        raw === 'invert_read' ||
        raw === 'paper_mono' ||
        raw === 'custom'
    ) {
        return raw;
    }
    return 'normal';
}

/**
 * @param {PresetId} presetId
 * @returns {ColorPresetItem | null}
 */
export function findPreset(presetId) {
    return COLOR_PRESETS.find((p) => p.id === presetId) ?? null;
}

/**
 * @param {Partial<ColorParams> | null | undefined} raw
 * @returns {ColorParams}
 */
export function normalizeParams(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
        brightness: clampFloat(src.brightness, PARAM_LIMITS.brightness.min, PARAM_LIMITS.brightness.max, DEFAULT_PARAMS.brightness),
        contrast: clampFloat(src.contrast, PARAM_LIMITS.contrast.min, PARAM_LIMITS.contrast.max, DEFAULT_PARAMS.contrast),
        saturate: clampFloat(src.saturate, PARAM_LIMITS.saturate.min, PARAM_LIMITS.saturate.max, DEFAULT_PARAMS.saturate),
        warmth: clampFloat(src.warmth, PARAM_LIMITS.warmth.min, PARAM_LIMITS.warmth.max, DEFAULT_PARAMS.warmth),
        sepia: clampFloat(src.sepia, PARAM_LIMITS.sepia.min, PARAM_LIMITS.sepia.max, DEFAULT_PARAMS.sepia),
        grayscale: Boolean(src.grayscale),
        invert: Boolean(src.invert),
    };
}

/**
 * 判断参数是否等于默认中性态（避免无效果时仍触发 GPU 合成层）
 * @param {ColorParams} params
 * @returns {boolean}
 */
export function isNeutralParams(params) {
    return (
        Math.abs(params.brightness - 1) < 0.005 &&
        Math.abs(params.contrast - 1) < 0.005 &&
        Math.abs(params.saturate - 1) < 0.005 &&
        params.warmth < 0.005 &&
        params.sepia < 0.005 &&
        !params.grayscale &&
        !params.invert
    );
}

/**
 * 反推当前参数匹配的预设 ID，未匹配任何预设则返回 'custom'
 * @param {ColorParams} params
 * @returns {PresetId}
 */
export function detectPresetId(params) {
    for (const preset of COLOR_PRESETS) {
        const p = preset.params;
        if (
            Math.abs(params.brightness - p.brightness) < 0.005 &&
            Math.abs(params.contrast - p.contrast) < 0.005 &&
            Math.abs(params.saturate - p.saturate) < 0.005 &&
            Math.abs(params.warmth - p.warmth) < 0.005 &&
            Math.abs(params.sepia - p.sepia) < 0.005 &&
            params.grayscale === p.grayscale &&
            params.invert === p.invert
        ) {
            return preset.id;
        }
    }
    return 'custom';
}

/**
 * 生成画布 CSS filter 值；全中性时返回 'none'
 * @param {ColorParams} params
 * @returns {string}
 */
export function buildCssFilter(params) {
    const parts = [];
    if (Math.abs(params.brightness - 1) >= 0.005) {
        parts.push(`brightness(${params.brightness.toFixed(2)})`);
    }
    if (Math.abs(params.contrast - 1) >= 0.005) {
        parts.push(`contrast(${params.contrast.toFixed(2)})`);
    }
    if (Math.abs(params.saturate - 1) >= 0.005) {
        parts.push(`saturate(${params.saturate.toFixed(2)})`);
    }
    if (params.sepia >= 0.005) {
        parts.push(`sepia(${params.sepia.toFixed(2)})`);
    }
    if (params.grayscale) {
        parts.push('grayscale(1)');
    }
    if (params.invert) {
        // 反色时叠加 180deg 色相旋转，尽量保持照片/图标颜色观感自然
        parts.push('invert(1)', 'hue-rotate(180deg)');
    }
    return parts.length > 0 ? parts.join(' ') : 'none';
}