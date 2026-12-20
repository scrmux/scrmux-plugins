// plugins/color-grading/panel.js
import { COLOR_PRESETS, DEFAULT_PARAMS, PARAM_LIMITS } from './presets.js';

/**
 * @typedef {'brightness' | 'contrast' | 'saturate' | 'warmth' | 'sepia'} SliderParamKey
 *
 * @typedef {Object} PanelSnapshot
 * @property {boolean} enabled
 * @property {boolean} bypassing
 * @property {boolean} isNeutral
 * @property {import('./presets.js').PresetId} presetId
 * @property {import('./presets.js').ColorParams} params
 */

/** @type {ReadonlyArray<{ key: SliderParamKey, labelKey: string }>} */
const SLIDER_FIELDS = Object.freeze([
    { key: 'brightness', labelKey: 'param_brightness' },
    { key: 'contrast', labelKey: 'param_contrast' },
    { key: 'saturate', labelKey: 'param_saturate' },
    { key: 'warmth', labelKey: 'param_warmth' },
    { key: 'sepia', labelKey: 'param_sepia' },
]);

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/**
 * @param {number} value
 * @returns {string}
 */
function formatPercent(value) {
    return `${Math.round(value * 100)}%`;
}

/**
 * 悬浮调色与护眼滤镜控制面板
 */
export class ColorGradingPanel {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   signal: AbortSignal,
     *   t: import('./i18n.js').TranslateFn,
     *   onToggleEnabled: (enabled: boolean) => void,
     *   onSelectPreset: (presetId: import('./presets.js').BuiltinPresetId) => void,
     *   onParamChange: (patch: Partial<import('./presets.js').ColorParams>) => void,
     *   onReset: () => void,
     *   onBypassChange: (bypassing: boolean) => void,
     * }} deps
     */
    constructor({
        overlay,
        signal,
        t,
        onToggleEnabled,
        onSelectPreset,
        onParamChange,
        onReset,
        onBypassChange,
    }) {
        this.overlay = overlay;
        this.signal = signal;
        this.t = t;
        this.onToggleEnabled = onToggleEnabled;
        this.onSelectPreset = onSelectPreset;
        this.onParamChange = onParamChange;
        this.onReset = onReset;
        this.onBypassChange = onBypassChange;

        this.visible = false;
        /** @type {PanelSnapshot | null} */
        this.lastSnapshot = null;
        this.refs = {};
        this.root = this.#buildDOM();
        this.syncStaticLabels();
        this.overlay.appendChild(this.root);
    }

    #buildDOM() {
        const panel = el('div', 'scrmux-cg-panel');
        panel.hidden = true;

        // 阻止面板内交互穿透至远端输入层
        for (const evt of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'keyup']) {
            panel.addEventListener(evt, (e) => e.stopPropagation(), { signal: this.signal });
        }

        document.addEventListener(
            'pointerdown',
            (e) => {
                if (!this.visible) return;
                if (e.target instanceof Node && panel.contains(e.target)) return;
                if (e.target instanceof Element && e.target.closest('#colorGradingBtn')) return;
                this.hide();
            },
            { signal: this.signal }
        );

        document.addEventListener(
            'keydown',
            (e) => {
                if (this.visible && e.key === 'Escape') {
                    e.stopPropagation();
                    this.hide();
                }
            },
            { capture: true, signal: this.signal }
        );

        // --- Header ---
        const header = el('div', 'scrmux-cg-header');
        const titleWrap = el('div', 'scrmux-cg-title-wrap');
        const statusDot = el('span', 'scrmux-cg-dot');
        const titleEl = el('span', 'scrmux-cg-title');
        titleWrap.append(statusDot, titleEl);

        const closeBtn = el('button', 'scrmux-cg-close', '✕');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => this.hide(), { signal: this.signal });
        header.append(titleWrap, closeBtn);

        // --- 主开关 + 状态 + 操作栏 ---
        const masterRow = el('div', 'scrmux-cg-master');
        const switchLabel = el('label', 'scrmux-cg-switch-wrap');
        const enableCheckbox = document.createElement('input');
        enableCheckbox.type = 'checkbox';
        enableCheckbox.className = 'scrmux-cg-checkbox';
        enableCheckbox.addEventListener(
            'change',
            () => this.onToggleEnabled(enableCheckbox.checked),
            { signal: this.signal }
        );
        const enableText = el('span', 'scrmux-cg-enable-text');
        const statusBadge = el('span', 'scrmux-cg-pill');
        switchLabel.append(enableCheckbox, enableText, statusBadge);
        masterRow.append(switchLabel);

        // --- 场景预设 ---
        const presetSection = el('div', 'scrmux-cg-section');
        const presetTitle = el('div', 'scrmux-cg-label');
        const presetGrid = el('div', 'scrmux-cg-presets');
        /** @type {Map<import('./presets.js').BuiltinPresetId, { btn: HTMLButtonElement, labelKey: string }>} */
        const presetButtons = new Map();
        for (const preset of COLOR_PRESETS) {
            const btn = el('button', 'scrmux-cg-chip');
            btn.type = 'button';
            btn.addEventListener(
                'click',
                () => this.onSelectPreset(preset.id),
                { signal: this.signal }
            );
            presetButtons.set(preset.id, { btn, labelKey: preset.labelKey });
            presetGrid.append(btn);
        }
        presetSection.append(presetTitle, presetGrid);

        // --- 快捷开关（智能反色 / 灰度模式） ---
        const quickRow = el('div', 'scrmux-cg-quick-row');
        const invertBtn = el('button', 'scrmux-cg-toggle-chip');
        invertBtn.type = 'button';
        invertBtn.addEventListener(
            'click',
            () => {
                const next = !(this.lastSnapshot?.params.invert ?? false);
                this.onParamChange({ invert: next });
            },
            { signal: this.signal }
        );

        const grayscaleBtn = el('button', 'scrmux-cg-toggle-chip');
        grayscaleBtn.type = 'button';
        grayscaleBtn.addEventListener(
            'click',
            () => {
                const next = !(this.lastSnapshot?.params.grayscale ?? false);
                this.onParamChange({ grayscale: next });
            },
            { signal: this.signal }
        );
        quickRow.append(invertBtn, grayscaleBtn);

        // --- 滑块精调 ---
        const adjustSection = el('div', 'scrmux-cg-section');
        const adjustHead = el('div', 'scrmux-cg-section-head');
        const adjustTitle = el('span', 'scrmux-cg-label');
        const hintEl = el('span', 'scrmux-cg-hint');
        adjustHead.append(adjustTitle, hintEl);

        const sliderList = el('div', 'scrmux-cg-sliders');
        /** @type {Map<SliderParamKey, { labelEl: HTMLSpanElement, labelKey: string, input: HTMLInputElement, valueEl: HTMLSpanElement }>} */
        const sliderRefs = new Map();

        for (const field of SLIDER_FIELDS) {
            const limits = PARAM_LIMITS[field.key];
            const row = el('div', 'scrmux-cg-slider-row');

            const metaRow = el('div', 'scrmux-cg-slider-meta');
            const labelEl = el('span', 'scrmux-cg-slider-label');
            const valueEl = el('span', 'scrmux-cg-slider-value', formatPercent(DEFAULT_PARAMS[field.key]));

            const resetSingle = () => {
                this.onParamChange({ [field.key]: DEFAULT_PARAMS[field.key] });
            };
            labelEl.addEventListener('dblclick', resetSingle, { signal: this.signal });
            valueEl.addEventListener('dblclick', resetSingle, { signal: this.signal });

            metaRow.append(labelEl, valueEl);

            const input = document.createElement('input');
            input.type = 'range';
            input.className = 'scrmux-cg-range';
            input.min = String(limits.min);
            input.max = String(limits.max);
            input.step = String(limits.step);
            input.value = String(DEFAULT_PARAMS[field.key]);
            input.addEventListener(
                'input',
                () => this.onParamChange({ [field.key]: Number(input.value) }),
                { signal: this.signal }
            );

            row.append(metaRow, input);
            sliderList.append(row);
            sliderRefs.set(field.key, { labelEl, labelKey: field.labelKey, input, valueEl });
        }
        adjustSection.append(adjustHead, sliderList);

        // --- 底部动作栏（按住看原画 + 全部重置） ---
        const footer = el('div', 'scrmux-cg-footer');
        const compareBtn = el('button', 'scrmux-cg-action-btn');
        compareBtn.type = 'button';

        const startBypass = (e) => {
            if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
            this.onBypassChange(true);
        };
        const endBypass = () => this.onBypassChange(false);

        compareBtn.addEventListener('pointerdown', startBypass, { signal: this.signal });
        compareBtn.addEventListener('pointerup', endBypass, { signal: this.signal });
        compareBtn.addEventListener('pointerleave', endBypass, { signal: this.signal });
        compareBtn.addEventListener('pointercancel', endBypass, { signal: this.signal });

        const resetBtn = el('button', 'scrmux-cg-action-btn scrmux-cg-action-btn--ghost');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', () => this.onReset(), { signal: this.signal });

        footer.append(compareBtn, resetBtn);

        panel.append(header, masterRow, presetSection, quickRow, adjustSection, footer);

        this.refs = {
            statusDot,
            titleEl,
            closeBtn,
            enableCheckbox,
            enableText,
            statusBadge,
            presetTitle,
            presetButtons,
            invertBtn,
            grayscaleBtn,
            adjustTitle,
            hintEl,
            sliderRefs,
            compareBtn,
            resetBtn,
        };

        return panel;
    }

    syncStaticLabels() {
        const r = this.refs;
        const t = this.t;
        r.titleEl.textContent = t('title');
        r.closeBtn.setAttribute('aria-label', t('close'));
        r.enableText.textContent = t('label_enabled');
        r.presetTitle.textContent = t('label_presets');
        r.invertBtn.textContent = t('toggle_invert');
        r.grayscaleBtn.textContent = t('toggle_grayscale');
        r.adjustTitle.textContent = t('label_adjustments');
        r.hintEl.textContent = t('hint_dblclick_reset');
        r.compareBtn.textContent = t('btn_compare');
        r.resetBtn.textContent = t('btn_reset');

        for (const { btn, labelKey } of r.presetButtons.values()) {
            btn.textContent = t(labelKey);
        }
        for (const { labelEl, labelKey } of r.sliderRefs.values()) {
            labelEl.textContent = t(labelKey);
        }
    }

    show() {
        this.visible = true;
        this.syncStaticLabels();
        if (this.lastSnapshot) {
            this.render(this.lastSnapshot);
        }
        this.root.hidden = false;
    }

    hide() {
        this.visible = false;
        this.onBypassChange(false);
        this.root.hidden = true;
    }

    toggle() {
        if (this.visible) {
            this.hide();
        } else {
            this.show();
        }
    }

    /**
     * @param {PanelSnapshot} snap
     */
    render(snap) {
        this.lastSnapshot = snap;
        const r = this.refs;
        const t = this.t;
        const isActive = snap.enabled && !snap.isNeutral && !snap.bypassing;

        r.statusDot.classList.toggle('is-active', isActive);
        r.enableCheckbox.checked = snap.enabled;

        if (snap.bypassing) {
            r.statusBadge.textContent = t('status_bypassed');
            r.statusBadge.dataset.state = 'bypass';
        } else if (isActive) {
            r.statusBadge.textContent = t('status_active');
            r.statusBadge.dataset.state = 'active';
        } else {
            r.statusBadge.textContent = t('status_neutral');
            r.statusBadge.dataset.state = 'idle';
        }

        for (const [id, { btn }] of r.presetButtons) {
            btn.classList.toggle('is-selected', snap.presetId === id);
        }

        r.invertBtn.classList.toggle('is-selected', snap.params.invert);
        r.grayscaleBtn.classList.toggle('is-selected', snap.params.grayscale);
        r.compareBtn.classList.toggle('is-pressed', snap.bypassing);
        r.compareBtn.disabled = !snap.enabled || snap.isNeutral;

        for (const [key, ref] of r.sliderRefs) {
            const val = snap.params[key];
            if (document.activeElement !== ref.input) {
                ref.input.value = String(val);
            }
            ref.valueEl.textContent = formatPercent(val);
        }
    }
}