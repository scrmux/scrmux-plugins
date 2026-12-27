// config-modal.js
import { GAMEPAD_LAYOUT_LIST } from './layouts.js';

/**
 * 手柄快捷配置弹窗（支持商店齿轮与 Overlay 快捷按钮双入口，兼容全屏容器）
 * @param {{
 *   createOverlay: (className: string) => HTMLElement,
 *   signal: AbortSignal,
 *   getConfig: () => import('./layouts.js').DEFAULT_CONFIG,
 *   onPatch: (patch: Record<string, any>) => void,
 *   onReset: () => void,
 * }} deps
 */
export function createGamepadConfigModal({ createOverlay, signal, getConfig, onPatch, onReset }) {
    let backdrop = null;
    let controls = null;

    function syncUI() {
        if (!controls) return;
        const cfg = getConfig();

        for (const [id, card] of controls.layoutCards) {
            const active = cfg.layout === id;
            card.classList.toggle('is-active', active);
            card.setAttribute('aria-pressed', String(active));
        }

        controls.showOverlay.checked = cfg.showOverlay;
        controls.floatingSticks.checked = cfg.floatingSticks;
        controls.floatingSticks.disabled = !cfg.showOverlay;

        controls.opacity.value = String(cfg.opacity);
        controls.opacityVal.textContent = `${Math.round(cfg.opacity * 100)}%`;

        controls.scale.value = String(cfg.scale);
        controls.scaleVal.textContent = `${Math.round(cfg.scale * 100)}%`;

        controls.deadzone.value = String(cfg.deadzone);
        controls.deadzoneVal.textContent = cfg.deadzone.toFixed(2);
    }

    function makeToggleRow(title, desc, onChange) {
        const row = document.createElement('label');
        row.className = 'gp-cfg-row';

        const text = document.createElement('div');
        text.className = 'gp-cfg-row-text';
        const titleEl = document.createElement('div');
        titleEl.className = 'gp-cfg-row-title';
        titleEl.textContent = title;
        const descEl = document.createElement('div');
        descEl.className = 'gp-cfg-row-desc';
        descEl.textContent = desc;
        text.append(titleEl, descEl);

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'gp-cfg-switch';
        input.addEventListener('change', () => onChange(input.checked), { signal });

        row.append(text, input);
        return { row, input };
    }

    function makeSliderRow(title, min, max, step, onInput) {
        const wrap = document.createElement('div');
        wrap.className = 'gp-cfg-slider-row';

        const head = document.createElement('div');
        head.className = 'gp-cfg-slider-head';
        const label = document.createElement('span');
        label.className = 'gp-cfg-row-title';
        label.textContent = title;
        const valEl = document.createElement('span');
        valEl.className = 'gp-cfg-slider-val';
        head.append(label, valEl);

        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'gp-cfg-range';
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.addEventListener('input', () => onInput(Number(input.value)), { signal });

        wrap.append(head, input);
        return { wrap, input, valEl };
    }

    function ensureDOM() {
        if (backdrop) return backdrop;

        backdrop = createOverlay('gp-cfg-backdrop');
        backdrop.style.cssText = '';
        backdrop.hidden = true;

        // 隔离弹窗内所有输入事件，避免穿透到远程画布或底层自由摇杆
        for (const evt of ['pointerdown', 'touchstart', 'wheel', 'mousedown']) {
            backdrop.addEventListener(evt, (e) => e.stopPropagation(), { signal });
        }
        backdrop.addEventListener(
            'click',
            (e) => {
                if (e.target === backdrop) close();
            },
            { signal }
        );

        const panel = document.createElement('div');
        panel.className = 'gp-cfg-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', 'Gamepad Settings');

        // Header
        const header = document.createElement('div');
        header.className = 'gp-cfg-header';
        const heading = document.createElement('div');
        heading.className = 'gp-cfg-title';
        heading.textContent = 'Gamepad Settings';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'gp-cfg-close';
        closeBtn.textContent = '×';
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.addEventListener('click', close, { signal });
        header.append(heading, closeBtn);

        // Body
        const body = document.createElement('div');
        body.className = 'gp-cfg-body';

        // 1. Controller layout selector
        const sectionTitle = document.createElement('div');
        sectionTitle.className = 'gp-cfg-section-label';
        sectionTitle.textContent = 'Controller Layout';

        const layoutGrid = document.createElement('div');
        layoutGrid.className = 'gp-cfg-layouts';
        const layoutCards = new Map();

        for (const layout of GAMEPAD_LAYOUT_LIST) {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = `gp-cfg-layout-card gp-cfg-layout-card--${layout.id}`;

            const nameEl = document.createElement('div');
            nameEl.className = 'gp-cfg-layout-name';
            nameEl.textContent = layout.name;

            const tagEl = document.createElement('div');
            tagEl.className = 'gp-cfg-layout-tagline';
            tagEl.textContent = layout.tagline;

            card.append(nameEl, tagEl);
            card.addEventListener(
                'click',
                () => {
                    onPatch({ layout: layout.id });
                    syncUI();
                },
                { signal }
            );
            layoutCards.set(layout.id, card);
            layoutGrid.appendChild(card);
        }

        // 2. Toggles
        const showOverlayCtrl = makeToggleRow(
            'Show Virtual Controls',
            'Display on-screen buttons and sticks. Turn off for physical controller only.',
            (checked) => {
                onPatch({ showOverlay: checked });
                syncUI();
            }
        );

        const floatingSticksCtrl = makeToggleRow(
            'Floating Sticks (Free-Touch)',
            'Touch anywhere on the left/right half of the screen for sticks and hide fixed sticks.',
            (checked) => {
                onPatch({ floatingSticks: checked });
                syncUI();
            }
        );

        // 3. Sliders
        const opacityCtrl = makeSliderRow('Overlay Opacity', 0.25, 1, 0.05, (val) => {
            onPatch({ opacity: val });
            syncUI();
        });
        const scaleCtrl = makeSliderRow('Overlay Scale', 0.75, 1.25, 0.05, (val) => {
            onPatch({ scale: val });
            syncUI();
        });
        const deadzoneCtrl = makeSliderRow('Physical Stick Deadzone', 0.02, 0.25, 0.01, (val) => {
            onPatch({ deadzone: val });
            syncUI();
        });

        body.append(
            sectionTitle,
            layoutGrid,
            showOverlayCtrl.row,
            floatingSticksCtrl.row,
            opacityCtrl.wrap,
            scaleCtrl.wrap,
            deadzoneCtrl.wrap
        );

        // Footer
        const footer = document.createElement('div');
        footer.className = 'gp-cfg-footer';

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'gp-cfg-btn';
        resetBtn.textContent = 'Reset';
        resetBtn.addEventListener(
            'click',
            () => {
                onReset();
                syncUI();
            },
            { signal }
        );

        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'gp-cfg-btn gp-cfg-btn--primary';
        doneBtn.textContent = 'Done';
        doneBtn.addEventListener('click', close, { signal });

        footer.append(resetBtn, doneBtn);
        panel.append(header, body, footer);
        backdrop.appendChild(panel);

        document.addEventListener(
            'keydown',
            (e) => {
                if (!backdrop || backdrop.hidden) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    close();
                }
            },
            { capture: true, signal }
        );

        controls = {
            layoutCards,
            showOverlay: showOverlayCtrl.input,
            floatingSticks: floatingSticksCtrl.input,
            opacity: opacityCtrl.input,
            opacityVal: opacityCtrl.valEl,
            scale: scaleCtrl.input,
            scaleVal: scaleCtrl.valEl,
            deadzone: deadzoneCtrl.input,
            deadzoneVal: deadzoneCtrl.valEl,
        };

        return backdrop;
    }

    function open() {
        ensureDOM();
        syncUI();
        backdrop.hidden = false;
    }

    function close() {
        if (backdrop) {
            backdrop.hidden = true;
        }
    }

    return Object.freeze({
        open,
        close,
        syncUI,
        isOpen: () => Boolean(backdrop && !backdrop.hidden),
    });
}