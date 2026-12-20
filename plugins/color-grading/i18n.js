// plugins/color-grading/i18n.js

/**
 * @typedef {'en' | 'zh' | 'ja'} PluginLang
 * @typedef {(key: string, params?: Record<string, string | number>) => string} TranslateFn
 */

/** @type {Record<string, Record<PluginLang, string>>} */
const DICTIONARY = {
    title: {
        en: 'Color Grading & Eye Care',
        zh: '画面调色 & 护眼滤镜',
        ja: '画質調整 & アイケア',
    },
    close: {
        en: 'Close',
        zh: '关闭',
        ja: '閉じる',
    },
    btn_compare: {
        en: 'Hold Original',
        zh: '按住对比',
        ja: '長押し比較',
    },
    btn_reset: {
        en: 'Reset',
        zh: '重置',
        ja: 'リセット',
    },
    label_enabled: {
        en: 'Enable Filter',
        zh: '启用滤镜效果',
        ja: 'フィルターを有効化',
    },
    status_active: {
        en: 'Active',
        zh: '生效中',
        ja: '適用中',
    },
    status_neutral: {
        en: 'Original',
        zh: '原画',
        ja: 'オリジナル',
    },
    status_bypassed: {
        en: 'Bypassed',
        zh: '对比原画中',
        ja: '比較中',
    },
    label_presets: {
        en: 'Presets',
        zh: '场景预设',
        ja: 'プリセット',
    },
    preset_normal: {
        en: 'Normal',
        zh: '默认原画',
        ja: '標準',
    },
    preset_night_care: {
        en: 'Night Care',
        zh: '夜间护眼',
        ja: '夜間アイケア',
    },
    preset_limited_rgb: {
        en: 'RGB Fix',
        zh: '灰阶补偿',
        ja: 'RGB補正',
    },
    preset_shadow_boost: {
        en: 'Dark Boost',
        zh: '暗部提亮',
        ja: '暗部ブースト',
    },
    preset_invert_read: {
        en: 'Invert Read',
        zh: '反色阅读',
        ja: '反転読書',
    },
    preset_paper_mono: {
        en: 'E-Ink Mono',
        zh: '墨水灰度',
        ja: 'モノクロ',
    },
    preset_custom: {
        en: 'Custom',
        zh: '自定义',
        ja: 'カスタム',
    },
    toggle_invert: {
        en: 'Invert (Smart)',
        zh: '智能反色',
        ja: '反転表示',
    },
    toggle_grayscale: {
        en: 'Grayscale',
        zh: '灰度模式',
        ja: 'グレースケール',
    },
    label_adjustments: {
        en: 'Fine Tune',
        zh: '精细调节',
        ja: '微調整',
    },
    hint_dblclick_reset: {
        en: 'Dbl-click label to reset',
        zh: '双击单项重置',
        ja: 'ダブルクリックで戻す',
    },
    param_brightness: {
        en: 'Brightness',
        zh: '亮度',
        ja: '明るさ',
    },
    param_contrast: {
        en: 'Contrast',
        zh: '对比度',
        ja: 'コントラスト',
    },
    param_saturate: {
        en: 'Saturation',
        zh: '饱和度',
        ja: '彩度',
    },
    param_warmth: {
        en: 'Warm Tint',
        zh: '暖色护眼',
        ja: '暖色ティント',
    },
    param_sepia: {
        en: 'Sepia',
        zh: '复古暖调',
        ja: 'セピア',
    },
    tooltip_idle: {
        en: 'Color Grading & Eye Care',
        zh: '画面调色 & 护眼滤镜',
        ja: '画質調整 & アイケア',
    },
    tooltip_active: {
        en: 'Color Grading: {preset}',
        zh: '画面调色生效中：{preset}',
        ja: '画質調整適用中: {preset}',
    },
    toast_reset: {
        en: 'Color grading reset to original.',
        zh: '已重置为默认原画',
        ja: '標準画質にリセットしました。',
    },
    toast_enabled: {
        en: 'Color filter enabled.',
        zh: '画面滤镜已开启',
        ja: 'フィルターを有効にしました。',
    },
    toast_disabled: {
        en: 'Color filter disabled.',
        zh: '画面滤镜已关闭',
        ja: 'フィルターを無効にしました。',
    },
};

/**
 * @param {string | undefined | null} rawLang
 * @returns {PluginLang}
 */
export function normalizeLang(rawLang) {
    const code = String(rawLang || '').trim().toLowerCase();
    if (code.startsWith('zh') || code === 'cn') return 'zh';
    if (code.startsWith('ja') || code === 'jp') return 'ja';
    return 'en';
}

/**
 * @param {{ getLang?: () => string } | null | undefined} hostI18n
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