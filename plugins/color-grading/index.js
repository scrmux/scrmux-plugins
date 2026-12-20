// plugins/color-grading/index.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import manifest from './manifest.json';
import styles from './style.css';
import {
    DEFAULT_PARAMS,
    buildCssFilter,
    detectPresetId,
    findPreset,
    isNeutralParams,
    normalizeParams,
    parsePresetId,
} from './presets.js';
import { createTranslator } from './i18n.js';
import { ColorGradingPanel } from './panel.js';

/**
 * @param {any} storage
 * @returns {{ enabled: boolean, presetId: import('./presets.js').PresetId, params: import('./presets.js').ColorParams }}
 */
function readStateFromStorage(storage) {
    const enabled = Boolean(storage.get('enabled', true));
    const storedPreset = parsePresetId(storage.get('preset', 'normal'));
    const params = normalizeParams({
        brightness: storage.get('brightness', DEFAULT_PARAMS.brightness),
        contrast: storage.get('contrast', DEFAULT_PARAMS.contrast),
        saturate: storage.get('saturate', DEFAULT_PARAMS.saturate),
        warmth: storage.get('warmth', DEFAULT_PARAMS.warmth),
        sepia: storage.get('sepia', DEFAULT_PARAMS.sepia),
        grayscale: storage.get('grayscale', DEFAULT_PARAMS.grayscale),
        invert: storage.get('invert', DEFAULT_PARAMS.invert),
    });

    const detected = detectPresetId(params);
    return {
        enabled,
        presetId: detected !== 'custom' ? detected : storedPreset,
        params,
    };
}

export default definePlugin({
    id: manifest.id,
    permissions: [PERMISSIONS.UI],

    setup(ctx) {
        const t = createTranslator(ctx.i18n);

        ctx.ui.injectStyle(styles);

        // 暖色覆盖层置于画布上方、所有插件 UI 层下方
        const tintLayer = ctx.ui.createOverlay('scrmux-cg-tint');
        tintLayer.style.zIndex = '5';
        tintLayer.style.pointerEvents = 'none';
        tintLayer.style.display = 'none';

        const panelOverlay = ctx.ui.createOverlay('scrmux-cg-overlay');
        const container = ctx.screen.getContainer();

        let state = readStateFromStorage(ctx.storage);
        let bypassing = false;
        let suppressStorageEvent = false;
        /** @type {number | null} */
        let saveTimer = null;

        const persistNow = () => {
            if (saveTimer !== null) {
                clearTimeout(saveTimer);
                saveTimer = null;
            }
            suppressStorageEvent = true;
            try {
                ctx.storage.set('enabled', state.enabled);
                ctx.storage.set('preset', state.presetId);
                ctx.storage.set('brightness', state.params.brightness);
                ctx.storage.set('contrast', state.params.contrast);
                ctx.storage.set('saturate', state.params.saturate);
                ctx.storage.set('warmth', state.params.warmth);
                ctx.storage.set('sepia', state.params.sepia);
                ctx.storage.set('grayscale', state.params.grayscale);
                ctx.storage.set('invert', state.params.invert);
            } finally {
                suppressStorageEvent = false;
            }
        };

        const schedulePersist = () => {
            if (saveTimer !== null) clearTimeout(saveTimer);
            saveTimer = window.setTimeout(() => {
                saveTimer = null;
                persistNow();
            }, 150);
        };

        const getPresetLabel = (presetId) => {
            const preset = findPreset(presetId);
            return preset ? t(preset.labelKey) : t('preset_custom');
        };

        const btn = ctx.ui.addButton({
            id: 'colorGradingBtn',
            title: t('tooltip_idle'),
            onClick: () => {
                btn.blur();
                panel.toggle();
            },
        });

        const applyVisuals = () => {
            const neutral = isNeutralParams(state.params);
            const active = state.enabled && !neutral && !bypassing;

            if (container) {
                if (active) {
                    const filterCss = buildCssFilter(state.params);
                    if (filterCss !== 'none') {
                        container.dataset.scrmuxCgActive = 'true';
                        container.style.setProperty('--scrmux-cg-filter', filterCss);
                    } else {
                        delete container.dataset.scrmuxCgActive;
                        container.style.removeProperty('--scrmux-cg-filter');
                    }
                } else {
                    delete container.dataset.scrmuxCgActive;
                    container.style.removeProperty('--scrmux-cg-filter');
                }
            }

            if (active && state.params.warmth >= 0.005) {
                tintLayer.style.display = 'block';
                tintLayer.style.opacity = state.params.warmth.toFixed(2);
            } else {
                tintLayer.style.opacity = '0';
                tintLayer.style.display = 'none';
            }

            const toolbarActive = state.enabled && !neutral;
            btn.classList.toggle('is-active', toolbarActive);
            btn.title = toolbarActive
                ? t('tooltip_active', { preset: getPresetLabel(state.presetId) })
                : t('tooltip_idle');

            panel.render({
                enabled: state.enabled,
                bypassing,
                isNeutral: neutral,
                presetId: state.presetId,
                params: state.params,
            });
        };

        const panel = new ColorGradingPanel({
            overlay: panelOverlay,
            signal: ctx.signal,
            t,
            onToggleEnabled: (enabled) => {
                state.enabled = enabled;
                applyVisuals();
                persistNow();
                ctx.ui.toast(enabled ? t('toast_enabled') : t('toast_disabled'), 1400);
            },
            onSelectPreset: (presetId) => {
                const preset = findPreset(presetId);
                if (!preset) return;
                state.enabled = presetId !== 'normal' ? true : state.enabled;
                state.presetId = preset.id;
                state.params = normalizeParams(preset.params);
                applyVisuals();
                persistNow();
            },
            onParamChange: (patch) => {
                state.params = normalizeParams({ ...state.params, ...patch });
                state.presetId = detectPresetId(state.params);
                if (!state.enabled && !isNeutralParams(state.params)) {
                    state.enabled = true;
                }
                applyVisuals();
                schedulePersist();
            },
            onReset: () => {
                state.presetId = 'normal';
                state.params = normalizeParams(DEFAULT_PARAMS);
                bypassing = false;
                applyVisuals();
                persistNow();
                ctx.ui.toast(t('toast_reset'), 1600);
            },
            onBypassChange: (next) => {
                if (bypassing === next) return;
                bypassing = next;
                applyVisuals();
            },
        });

        // 商店设置弹窗修改或跨标签页同步时实时热更新
        ctx.storage.onChange((event) => {
            if (suppressStorageEvent) return;
            const prevPreset = state.presetId;
            if (event?.key === 'preset' && event.newValue && event.newValue !== prevPreset) {
                const matched = findPreset(parsePresetId(event.newValue));
                if (matched) {
                    state.presetId = matched.id;
                    state.params = normalizeParams(matched.params);
                    applyVisuals();
                    return;
                }
            }
            state = readStateFromStorage(ctx.storage);
            applyVisuals();
        });

        // 初始化应用一次
        applyVisuals();

        ctx.onCleanup(() => {
            if (saveTimer !== null) {
                persistNow();
            }
            if (container) {
                delete container.dataset.scrmuxCgActive;
                container.style.removeProperty('--scrmux-cg-filter');
            }
            tintLayer.style.display = 'none';
        });
    },
});