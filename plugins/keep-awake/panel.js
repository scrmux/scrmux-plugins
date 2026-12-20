// plugins/keep-awake/panel.js

const DURATION_PRESETS = Object.freeze([
    { min: 30, label: '30m' },
    { min: 60, label: '1h' },
    { min: 120, label: '2h' },
    { min: 240, label: '4h' },
    { min: 0, label: '∞' },
]);

/** @type {ReadonlyArray<{ value: 'mouse' | 'key' | 'none', labelKey: string }>} */
const REMOTE_MODES = Object.freeze([
    { value: 'mouse', labelKey: 'mode_mouse' },
    { value: 'key', labelKey: 'mode_key' },
    { value: 'none', labelKey: 'mode_none' },
]);

/**
 * @param {number | null | undefined} ms
 * @param {import('./i18n.js').TranslateFn} t
 * @returns {string}
 */
export function formatDuration(ms, t) {
    if (ms === null || ms === undefined) return t('unlimited');
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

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
 * 悬浮保活控制面板（挂载在 ctx.ui.createOverlay 上，隔离输入事件不穿透到远端）
 */
export class KeepAwakePanel {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   signal: AbortSignal,
     *   t: import('./i18n.js').TranslateFn,
     *   onToggle: () => void,
     *   onConfigChange: (patch: Partial<import('./engine.js').KeepAwakeConfig>) => void,
     *   onTestPulse: () => void,
     * }} deps
     */
    constructor({ overlay, signal, t, onToggle, onConfigChange, onTestPulse }) {
        this.overlay = overlay;
        this.signal = signal;
        this.t = t;
        this.onToggle = onToggle;
        this.onConfigChange = onConfigChange;
        this.onTestPulse = onTestPulse;

        this.visible = false;
        /** @type {ReturnType<import('./engine.js').KeepAwakeEngine['getSnapshot']> | null} */
        this.lastSnapshot = null;
        this.refs = {};
        this.root = this.#buildDOM();
        this.syncStaticLabels();
        this.overlay.appendChild(this.root);
    }

    #buildDOM() {
        const panel = el('div', 'scrmux-ka-panel');
        panel.hidden = true;

        for (const evt of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'keyup']) {
            panel.addEventListener(evt, (e) => e.stopPropagation(), { signal: this.signal });
        }

        document.addEventListener(
            'pointerdown',
            (e) => {
                if (!this.visible) return;
                if (e.target instanceof Node && panel.contains(e.target)) return;
                if (e.target instanceof Element && e.target.closest('#keepAwakeBtn')) return;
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
        const header = el('div', 'scrmux-ka-header');
        const titleWrap = el('div', 'scrmux-ka-title-wrap');
        const statusDot = el('span', 'scrmux-ka-dot');
        const titleEl = el('span', 'scrmux-ka-title');
        titleWrap.append(statusDot, titleEl);

        const closeBtn = el('button', 'scrmux-ka-close', '✕');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => this.hide(), { signal: this.signal });
        header.append(titleWrap, closeBtn);

        // --- 主开关 + 倒计时大屏 ---
        const hero = el('div', 'scrmux-ka-hero');
        const timerWrap = el('div', 'scrmux-ka-timer-wrap');
        const timerLabel = el('div', 'scrmux-ka-timer-label');
        const timerValue = el('div', 'scrmux-ka-timer-value', '--:--');
        timerWrap.append(timerLabel, timerValue);

        const toggleBtn = el('button', 'scrmux-ka-toggle-btn');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => this.onToggle(), { signal: this.signal });
        hero.append(timerWrap, toggleBtn);

        // --- 状态徽章栏 ---
        const statusRow = el('div', 'scrmux-ka-status-row');
        const wakeBadge = el('span', 'scrmux-ka-pill');
        const pulseBadge = el('span', 'scrmux-ka-pill');
        statusRow.append(wakeBadge, pulseBadge);

        // --- 开关：本机 Wake Lock ---
        const wakeRow = el('label', 'scrmux-ka-row scrmux-ka-switch-row');
        const wakeLabel = el('span', 'scrmux-ka-label');
        const wakeCheckbox = document.createElement('input');
        wakeCheckbox.type = 'checkbox';
        wakeCheckbox.className = 'scrmux-ka-checkbox';
        wakeCheckbox.addEventListener(
            'change',
            () => this.onConfigChange({ enableWakeLock: wakeCheckbox.checked }),
            { signal: this.signal }
        );
        wakeRow.append(wakeLabel, wakeCheckbox);

        // --- 分段选择：远端 Anti-AFK 模式 ---
        const modeSection = el('div', 'scrmux-ka-section');
        const modeHead = el('div', 'scrmux-ka-section-head');
        const modeLabel = el('span', 'scrmux-ka-label');
        const testBtn = el('button', 'scrmux-ka-link-btn');
        testBtn.type = 'button';
        testBtn.addEventListener('click', () => this.onTestPulse(), { signal: this.signal });
        modeHead.append(modeLabel, testBtn);

        const modeGroup = el('div', 'scrmux-ka-segmented');
        /** @type {Map<'mouse' | 'key' | 'none', { btn: HTMLButtonElement, labelKey: string }>} */
        const modeButtons = new Map();
        for (const item of REMOTE_MODES) {
            const btn = el('button', 'scrmux-ka-seg-btn');
            btn.type = 'button';
            btn.addEventListener(
                'click',
                () => this.onConfigChange({ remoteMode: item.value }),
                { signal: this.signal }
            );
            modeButtons.set(item.value, { btn, labelKey: item.labelKey });
            modeGroup.append(btn);
        }
        modeSection.append(modeHead, modeGroup);

        // --- 倒计时自动关闭 ---
        const durationSection = el('div', 'scrmux-ka-section');
        const durationLabel = el('div', 'scrmux-ka-label');

        const presetRow = el('div', 'scrmux-ka-presets');
        /** @type {Map<number, HTMLButtonElement>} */
        const presetButtons = new Map();
        for (const p of DURATION_PRESETS) {
            const btn = el('button', 'scrmux-ka-chip', p.label);
            btn.type = 'button';
            btn.addEventListener(
                'click',
                () => this.onConfigChange({ durationMin: p.min }),
                { signal: this.signal }
            );
            presetButtons.set(p.min, btn);
            presetRow.append(btn);
        }

        const customRow = el('div', 'scrmux-ka-inline-inputs');
        const durWrap = el('label', 'scrmux-ka-mini-field');
        const durFieldLabel = el('span');
        const durInput = document.createElement('input');
        durInput.type = 'number';
        durInput.min = '0';
        durInput.max = '1440';
        durInput.step = '5';
        durInput.addEventListener(
            'change',
            () => this.onConfigChange({ durationMin: Number(durInput.value) || 0 }),
            { signal: this.signal }
        );
        durWrap.append(durFieldLabel, durInput);

        const intWrap = el('label', 'scrmux-ka-mini-field');
        const intFieldLabel = el('span');
        const intInput = document.createElement('input');
        intInput.type = 'number';
        intInput.min = '5';
        intInput.max = '600';
        intInput.step = '5';
        intInput.addEventListener(
            'change',
            () => this.onConfigChange({ intervalSec: Number(intInput.value) || 45 }),
            { signal: this.signal }
        );
        intWrap.append(intFieldLabel, intInput);

        customRow.append(durWrap, intWrap);
        durationSection.append(durationLabel, presetRow, customRow);

        panel.append(header, hero, statusRow, wakeRow, modeSection, durationSection);

        this.refs = {
            titleEl,
            closeBtn,
            statusDot,
            timerLabel,
            timerValue,
            toggleBtn,
            wakeBadge,
            pulseBadge,
            wakeLabel,
            wakeCheckbox,
            modeLabel,
            testBtn,
            modeButtons,
            durationLabel,
            presetButtons,
            durFieldLabel,
            durInput,
            intFieldLabel,
            intInput,
        };

        return panel;
    }

    syncStaticLabels() {
        const r = this.refs;
        const t = this.t;
        r.titleEl.textContent = t('title');
        r.closeBtn.setAttribute('aria-label', t('close'));
        r.wakeLabel.textContent = t('label_wake_lock');
        r.modeLabel.textContent = t('label_remote_mode');
        r.testBtn.textContent = t('btn_test');
        r.durationLabel.textContent = t('label_duration');
        r.durFieldLabel.textContent = t('label_duration_min');
        r.intFieldLabel.textContent = t('label_interval_sec');

        for (const { btn, labelKey } of r.modeButtons.values()) {
            btn.textContent = t(labelKey);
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
     * 就地更新 UI 状态（每秒回调，避免重建节点导致输入框失焦）
     * @param {ReturnType<import('./engine.js').KeepAwakeEngine['getSnapshot']>} snap
     */
    render(snap) {
        this.lastSnapshot = snap;
        const r = this.refs;
        const t = this.t;
        const { active, config } = snap;

        r.statusDot.classList.toggle('is-active', active);
        r.toggleBtn.classList.toggle('is-active', active);
        r.toggleBtn.textContent = active ? t('btn_stop') : t('btn_start');

        if (!active) {
            r.timerLabel.textContent = t('status_standby');
            r.timerValue.textContent = config.durationMin > 0 ? `${config.durationMin}m` : '∞';
        } else if (snap.remainingMs === null) {
            r.timerLabel.textContent = t('status_running_unlimited');
            r.timerValue.textContent = '∞';
        } else {
            r.timerLabel.textContent = t('status_remaining');
            r.timerValue.textContent = formatDuration(snap.remainingMs, t);
        }

        // 本机 Wake Lock 状态
        const wakeKeyMap = {
            active: 'wake_active',
            suspended: 'wake_suspended',
            unsupported: 'wake_unsupported',
            error: 'wake_error',
            idle: config.enableWakeLock ? 'wake_standby' : 'wake_off',
        };
        r.wakeBadge.textContent = t(wakeKeyMap[snap.wakeLockStatus] || 'wake_standby');
        r.wakeBadge.title = snap.wakeLockError || '';
        r.wakeBadge.dataset.state = snap.wakeLockStatus;

        // 远端保活状态
        if (config.remoteMode === 'none') {
            r.pulseBadge.textContent = t('pulse_off');
            r.pulseBadge.dataset.state = 'idle';
        } else if (active) {
            r.pulseBadge.textContent =
                snap.nextPulseInSec !== null
                    ? t('pulse_active_next', { count: snap.pulseCount, sec: snap.nextPulseInSec })
                    : t('pulse_active', { count: snap.pulseCount });
            r.pulseBadge.dataset.state = snap.sessionStreaming ? 'active' : 'suspended';
        } else {
            r.pulseBadge.textContent = t('pulse_standby', { sec: config.intervalSec });
            r.pulseBadge.dataset.state = 'idle';
        }

        r.wakeCheckbox.checked = config.enableWakeLock;
        r.wakeCheckbox.disabled = !snap.wakeLockSupported;
        r.testBtn.disabled = config.remoteMode === 'none' || !snap.sessionStreaming;

        for (const [val, { btn }] of r.modeButtons) {
            btn.classList.toggle('is-selected', config.remoteMode === val);
        }
        for (const [min, btn] of r.presetButtons) {
            btn.classList.toggle('is-selected', config.durationMin === min);
        }

        if (document.activeElement !== r.durInput) {
            r.durInput.value = String(config.durationMin);
        }
        if (document.activeElement !== r.intInput) {
            r.intInput.value = String(config.intervalSec);
        }
    }
}