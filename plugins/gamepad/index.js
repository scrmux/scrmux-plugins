// index.js
import { definePlugin } from '@scrmux/sdk';
import GAMEPAD_CSS from './style.css';
import {
    GAMEPAD_BTN,
    BASE_PHYSICAL_BTN_MAP,
    DEFAULT_CONFIG,
    GAMEPAD_LAYOUTS,
    ICONS,
    resolveGamepadConfig,
} from './layouts.js';
import { createGamepadConfigModal } from './config-modal.js';

function createNeutralState() {
    return { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 };
}

function getActivePhysicalGamepad() {
    if (typeof navigator.getGamepads !== 'function') return null;
    const pads = navigator.getGamepads();
    if (!pads) return null;
    for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i].connected) return pads[i];
    }
    return null;
}

export default definePlugin({
    id: 'scrmux.official.gamepad',

    setup(ctx) {
        let enabled = false;
        let physicalRaf = null;
        let hadPhysicalPad = false;
        let lastSentSig = '';
        let styleInjected = false;

        let config = resolveGamepadConfig(ctx.storage.getAll());
        let renderedLayoutId = null;

        let overlayRoot = null;
        let overlayAbort = null;
        const stickResetters = [];
        const buttonResetters = [];

        const virtualState = createNeutralState();
        const physicalState = createNeutralState();
        let virtualLeftActive = false;
        let virtualRightActive = false;

        function ensureStyle() {
            if (styleInjected) return;
            styleInjected = true;
            ctx.ui.injectStyle(GAMEPAD_CSS);
        }

        function composeAndSend(force = false) {
            if (!enabled) return;
            const buttons = (virtualState.buttons | physicalState.buttons) >>> 0;
            const lt = Math.max(virtualState.lt, physicalState.lt);
            const rt = Math.max(virtualState.rt, physicalState.rt);
            const lx = virtualLeftActive ? virtualState.lx : physicalState.lx;
            const ly = virtualLeftActive ? virtualState.ly : physicalState.ly;
            const rx = virtualRightActive ? virtualState.rx : physicalState.rx;
            const ry = virtualRightActive ? virtualState.ry : physicalState.ry;

            const sig = `${buttons},${lt},${rt},${lx},${ly},${rx},${ry}`;
            if (!force && sig === lastSentSig) return;
            lastSentSig = sig;

            ctx.net.sendGamepad({
                controllerNumber: 0,
                activeMask: 0x01,
                buttons,
                lt,
                rt,
                lx,
                ly,
                rx,
                ry,
            });
        }

        function disconnectGamepad() {
            lastSentSig = '';
            ctx.net.sendGamepad({
                controllerNumber: 0,
                activeMask: 0,
                buttons: 0,
                lt: 0,
                rt: 0,
                lx: 0,
                ly: 0,
                rx: 0,
                ry: 0,
            });
        }

        function resetVirtualInputs(sendNow = true) {
            Object.assign(virtualState, createNeutralState());
            virtualLeftActive = false;
            virtualRightActive = false;

            for (const fn of stickResetters) fn();
            for (const fn of buttonResetters) fn();

            if (sendNow && enabled) {
                composeAndSend(true);
            }
        }

        function resetAllInputs(sendNow = true) {
            Object.assign(physicalState, createNeutralState());
            hadPhysicalPad = false;
            resetVirtualInputs(sendNow);
        }

        function setStickAxis(isLeft, nx, ny, active) {
            if (isLeft) {
                virtualLeftActive = active;
                virtualState.lx = nx;
                virtualState.ly = ny;
            } else {
                virtualRightActive = active;
                virtualState.rx = nx;
                virtualState.ry = ny;
            }
            composeAndSend();
        }

        // =====================================================================
        // 统一 Pointer Events 控件构建（按钮 / 固定摇杆 / 自由摇杆触控区）
        // =====================================================================

        function bindPadButton(el, bit, triggerKey, signal) {
            const activePointers = new Set();

            buttonResetters.push(() => {
                activePointers.clear();
                el.classList.remove('active');
            });

            const onDown = (e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const wasEmpty = activePointers.size === 0;
                activePointers.add(e.pointerId);
                try {
                    el.setPointerCapture(e.pointerId);
                } catch {}
                if (wasEmpty) {
                    el.classList.add('active');
                    if (bit) virtualState.buttons |= bit;
                    if (triggerKey) virtualState[triggerKey] = 255;
                    composeAndSend();
                }
            };

            const onUp = (e) => {
                if (!activePointers.delete(e.pointerId)) return;
                e.preventDefault();
                e.stopPropagation();
                if (activePointers.size === 0) {
                    el.classList.remove('active');
                    if (bit) virtualState.buttons &= ~bit;
                    if (triggerKey) virtualState[triggerKey] = 0;
                    composeAndSend();
                }
            };

            el.addEventListener('pointerdown', onDown, { signal });
            el.addEventListener('pointerup', onUp, { signal });
            el.addEventListener('pointercancel', onUp, { signal });
            el.addEventListener('lostpointercapture', onUp, { signal });
            el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
        }

        function makePadBtn(def, signal, extraClass = '') {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `gp-btn ${def.className || ''} ${extraClass}`.trim();
            if (def.icon) {
                b.innerHTML = def.icon;
                b.setAttribute('aria-label', def.label);
                b.title = def.label;
            } else {
                b.textContent = def.label;
            }
            bindPadButton(b, def.bit || 0, def.triggerKey || null, signal);
            return b;
        }

        function makeFixedStick(isLeft, labelText, signal) {
            const base = document.createElement('div');
            base.className = `gp-stick-base gp-fixed-stick ${isLeft ? 'gp-stick-base--left' : 'gp-stick-base--right'}`;
            const knob = document.createElement('div');
            knob.className = 'gp-stick-knob';
            knob.textContent = labelText;
            base.appendChild(knob);

            let activePointerId = null;

            const update = (clientX, clientY) => {
                const rect = base.getBoundingClientRect();
                const maxDist = Math.max(24, rect.width * 0.34);
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                let dx = clientX - cx;
                let dy = clientY - cy;
                const dist = Math.hypot(dx, dy);
                if (dist > maxDist) {
                    dx = (dx / dist) * maxDist;
                    dy = (dy / dist) * maxDist;
                }
                knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

                const nx = Math.round((dx / maxDist) * 32767);
                const ny = Math.round((-dy / maxDist) * 32767); // XInput Y 向上为正
                setStickAxis(isLeft, nx, ny, true);
            };

            const resetVisual = () => {
                activePointerId = null;
                base.classList.remove('active');
                knob.style.transform = 'translate(-50%, -50%)';
            };
            stickResetters.push(resetVisual);

            base.addEventListener(
                'pointerdown',
                (e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    if (activePointerId !== null) return;
                    e.preventDefault();
                    e.stopPropagation();
                    activePointerId = e.pointerId;
                    base.classList.add('active');
                    try {
                        base.setPointerCapture(e.pointerId);
                    } catch {}
                    update(e.clientX, e.clientY);
                },
                { signal }
            );

            base.addEventListener(
                'pointermove',
                (e) => {
                    if (e.pointerId !== activePointerId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    update(e.clientX, e.clientY);
                },
                { signal }
            );

            const onEnd = (e) => {
                if (e.pointerId !== activePointerId) return;
                e.preventDefault();
                e.stopPropagation();
                resetVisual();
                setStickAxis(isLeft, 0, 0, false);
            };
            base.addEventListener('pointerup', onEnd, { signal });
            base.addEventListener('pointercancel', onEnd, { signal });
            base.addEventListener('lostpointercapture', onEnd, { signal });
            base.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });

            return base;
        }

        function makeFloatingStickZone(isLeft, labelText, signal) {
            const zone = document.createElement('div');
            zone.className = `gp-float-zone ${isLeft ? 'gp-float-zone--left' : 'gp-float-zone--right'}`;

            // 落点动态显现的半透明摇杆视觉提示（平时隐藏）
            const visualBase = document.createElement('div');
            visualBase.className = `gp-stick-base gp-float-stick ${isLeft ? 'gp-stick-base--left' : 'gp-stick-base--right'}`;
            visualBase.hidden = true;

            const knob = document.createElement('div');
            knob.className = 'gp-stick-knob';
            knob.textContent = labelText;
            visualBase.appendChild(knob);
            zone.appendChild(visualBase);

            let activePointerId = null;
            let originX = 0;
            let originY = 0;

            const update = (clientX, clientY) => {
                const maxDist = Math.max(28, 40 * config.scale);
                let dx = clientX - originX;
                let dy = clientY - originY;
                const dist = Math.hypot(dx, dy);
                if (dist > maxDist) {
                    dx = (dx / dist) * maxDist;
                    dy = (dy / dist) * maxDist;
                }
                knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

                const nx = Math.round((dx / maxDist) * 32767);
                const ny = Math.round((-dy / maxDist) * 32767);
                setStickAxis(isLeft, nx, ny, true);
            };

            const resetVisual = () => {
                activePointerId = null;
                visualBase.classList.remove('active');
                visualBase.hidden = true;
                knob.style.transform = 'translate(-50%, -50%)';
            };
            stickResetters.push(resetVisual);

            zone.addEventListener(
                'pointerdown',
                (e) => {
                    if (!config.floatingSticks) return;
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    if (activePointerId !== null) return;
                    e.preventDefault();
                    e.stopPropagation();

                    const zoneRect = zone.getBoundingClientRect();
                    activePointerId = e.pointerId;
                    originX = e.clientX;
                    originY = e.clientY;

                    visualBase.style.left = `${e.clientX - zoneRect.left}px`;
                    visualBase.style.top = `${e.clientY - zoneRect.top}px`;
                    knob.style.transform = 'translate(-50%, -50%)';
                    visualBase.hidden = false;
                    visualBase.classList.add('active');

                    try {
                        zone.setPointerCapture(e.pointerId);
                    } catch {}
                    setStickAxis(isLeft, 0, 0, true);
                },
                { signal }
            );

            zone.addEventListener(
                'pointermove',
                (e) => {
                    if (e.pointerId !== activePointerId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    update(e.clientX, e.clientY);
                },
                { signal }
            );

            const onEnd = (e) => {
                if (e.pointerId !== activePointerId) return;
                e.preventDefault();
                e.stopPropagation();
                resetVisual();
                setStickAxis(isLeft, 0, 0, false);
            };
            zone.addEventListener('pointerup', onEnd, { signal });
            zone.addEventListener('pointercancel', onEnd, { signal });
            zone.addEventListener('lostpointercapture', onEnd, { signal });
            zone.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });

            return zone;
        }

        function buildDpad(signal) {
            const wrap = document.createElement('div');
            wrap.className = 'gp-dpad-wrap';
            const dpad = document.createElement('div');
            dpad.className = 'gp-dpad';

            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn({ label: '▲', bit: GAMEPAD_BTN.UP, className: 'gp-dpad-up' }, signal));
            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn({ label: '◀', bit: GAMEPAD_BTN.LEFT, className: 'gp-dpad-left' }, signal));
            const center = document.createElement('div');
            center.className = 'gp-dpad-center';
            dpad.appendChild(center);
            dpad.appendChild(makePadBtn({ label: '▶', bit: GAMEPAD_BTN.RIGHT, className: 'gp-dpad-right' }, signal));
            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn({ label: '▼', bit: GAMEPAD_BTN.DOWN, className: 'gp-dpad-down' }, signal));
            dpad.appendChild(document.createElement('div'));

            wrap.appendChild(dpad);
            return wrap;
        }

        function buildFaceButtons(layout, signal) {
            const abxy = document.createElement('div');
            abxy.className = 'gp-abxy';

            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn(layout.face.top, signal, 'gp-face-btn'));
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn(layout.face.left, signal, 'gp-face-btn'));
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn(layout.face.right, signal, 'gp-face-btn'));
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn(layout.face.bottom, signal, 'gp-face-btn'));
            abxy.appendChild(document.createElement('div'));

            return abxy;
        }

        function buildStickRow(isLeft, layout, signal) {
            const row = document.createElement('div');
            row.className = `gp-stick-row ${isLeft ? 'gp-stick-row--left' : 'gp-stick-row--right'}`;

            const stick = makeFixedStick(
                isLeft,
                isLeft ? layout.stickLabels.left : layout.stickLabels.right,
                signal
            );
            const clickBtn = makePadBtn(
                {
                    label: isLeft ? layout.stickLabels.l3 : layout.stickLabels.r3,
                    bit: isLeft ? GAMEPAD_BTN.L3 : GAMEPAD_BTN.R3,
                    className: 'gp-stick-click',
                },
                signal
            );

            if (isLeft) {
                row.append(stick, clickBtn);
            } else {
                row.append(clickBtn, stick);
            }
            return row;
        }

        function applyOverlayStyleState() {
            if (!overlayRoot) return;
            overlayRoot.dataset.layout = config.layout;
            overlayRoot.dataset.floatingSticks = String(config.floatingSticks);
            overlayRoot.style.setProperty('--gp-opacity', String(config.opacity));
            overlayRoot.style.setProperty('--gp-scale', String(config.scale));
            overlayRoot.hidden = !enabled || !config.showOverlay;
        }

        function rebuildOverlayLayout() {
            ensureStyle();
            if (!overlayRoot) {
                overlayRoot = ctx.ui.createOverlay('gp-overlay');
                overlayRoot.style.cssText = '';
            }

            if (overlayAbort) {
                overlayAbort.abort();
            }
            overlayAbort = new AbortController();
            const { signal } = overlayAbort;

            resetVirtualInputs(false);
            stickResetters.length = 0;
            buttonResetters.length = 0;

            const layout = GAMEPAD_LAYOUTS[config.layout] || GAMEPAD_LAYOUTS.xbox;
            renderedLayoutId = layout.id;

            // 1. 底层自由摇杆触控区（左右各 50%，位于按键层下方）
            const floatLayer = document.createElement('div');
            floatLayer.className = 'gp-float-layer';
            floatLayer.append(
                makeFloatingStickZone(true, layout.stickLabels.left, signal),
                makeFloatingStickZone(false, layout.stickLabels.right, signal)
            );

            // 2. 前景按钮布局层
            const controlsLayer = document.createElement('div');
            controlsLayer.className = 'gp-controls';

            // Left side
            const leftSide = document.createElement('div');
            leftSide.className = 'gp-side gp-side--left';
            const leftShoulders = document.createElement('div');
            leftShoulders.className = 'gp-row';
            for (const def of layout.shoulders.left) {
                leftShoulders.appendChild(makePadBtn(def, signal));
            }
            leftSide.appendChild(leftShoulders);

            for (const part of layout.leftOrder) {
                const node = part === 'stick' ? buildStickRow(true, layout, signal) : buildDpad(signal);
                if (part === layout.leftOrder[1]) node.classList.add('gp-lower-left');
                leftSide.appendChild(node);
            }

            // Center cluster (+ 快捷配置按钮)
            const centerGroup = document.createElement('div');
            centerGroup.className = 'gp-center';

            const quickCfgBtn = document.createElement('button');
            quickCfgBtn.type = 'button';
            quickCfgBtn.className = 'gp-quick-config-btn';
            quickCfgBtn.title = 'Gamepad Settings';
            quickCfgBtn.setAttribute('aria-label', 'Gamepad Settings');
            quickCfgBtn.innerHTML = `${ICONS.GEAR}<span>${layout.shortName}</span>`;
            quickCfgBtn.addEventListener(
                'pointerdown',
                (e) => {
                    e.stopPropagation();
                },
                { signal }
            );
            quickCfgBtn.addEventListener(
                'click',
                (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    configModal.open();
                },
                { signal }
            );
            centerGroup.appendChild(quickCfgBtn);

            for (const rowDefs of layout.centerRows) {
                const row = document.createElement('div');
                row.className = 'gp-row';
                for (const def of rowDefs) {
                    row.appendChild(makePadBtn(def, signal));
                }
                centerGroup.appendChild(row);
            }

            // Right side
            const rightSide = document.createElement('div');
            rightSide.className = 'gp-side gp-side--right';
            const rightShoulders = document.createElement('div');
            rightShoulders.className = 'gp-row';
            for (const def of layout.shoulders.right) {
                rightShoulders.appendChild(makePadBtn(def, signal));
            }
            rightSide.appendChild(rightShoulders);

            for (const part of layout.rightOrder) {
                const node = part === 'face' ? buildFaceButtons(layout, signal) : buildStickRow(false, layout, signal);
                if (part === layout.rightOrder[1]) node.classList.add('gp-lower-right');
                rightSide.appendChild(node);
            }

            controlsLayer.append(leftSide, centerGroup, rightSide);
            overlayRoot.replaceChildren(floatLayer, controlsLayer);
            applyOverlayStyleState();
        }

        // =====================================================================
        // 配置弹窗与持久化同步
        // =====================================================================

        function applyConfig(nextRaw) {
            const prevFloating = config.floatingSticks;
            config = resolveGamepadConfig(nextRaw);

            if (prevFloating !== config.floatingSticks) {
                resetVirtualInputs(true);
            }

            if (overlayRoot) {
                if (renderedLayoutId !== config.layout) {
                    rebuildOverlayLayout();
                } else {
                    applyOverlayStyleState();
                }
            }
            configModal.syncUI();
        }

        const configModal = createGamepadConfigModal({
            createOverlay: (cls) => {
                ensureStyle();
                return ctx.ui.createOverlay(cls);
            },
            signal: ctx.signal,
            getConfig: () => config,
            onPatch: (patch) => {
                const next = resolveGamepadConfig({ ...config, ...patch });
                for (const [key, val] of Object.entries(patch)) {
                    ctx.storage.set(key, next[key] !== undefined ? next[key] : val);
                }
                applyConfig(next);
            },
            onReset: () => {
                for (const [key, val] of Object.entries(DEFAULT_CONFIG)) {
                    ctx.storage.set(key, val);
                }
                applyConfig(DEFAULT_CONFIG);
            },
        });

        ctx.ui.onConfigure(() => configModal.open());
        ctx.storage.onChange((event) => {
            applyConfig(event?.data || ctx.storage.getAll());
        });

        // =====================================================================
        // 物理手柄轮询
        // =====================================================================

        function stopPhysicalPolling() {
            if (physicalRaf !== null) {
                cancelAnimationFrame(physicalRaf);
                physicalRaf = null;
            }
        }

        function pollPhysicalGamepads() {
            if (!enabled) return;

            const pad = getActivePhysicalGamepad();
            if (pad) {
                hadPhysicalPad = true;
                const layout = GAMEPAD_LAYOUTS[config.layout] || GAMEPAD_LAYOUTS.xbox;
                let buttons = 0;

                for (const [idx, flag] of BASE_PHYSICAL_BTN_MAP) {
                    if (pad.buttons[idx]?.pressed) buttons |= flag;
                }
                if (Array.isArray(layout.extraPhysicalButtons)) {
                    for (const [idx, flag] of layout.extraPhysicalButtons) {
                        if (pad.buttons[idx]?.pressed) buttons |= flag;
                    }
                }

                const deadzone = config.deadzone;
                const axis = (v) => {
                    const n = v || 0;
                    if (Math.abs(n) < deadzone) return 0;
                    return Math.round(Math.max(-1, Math.min(1, n)) * 32767);
                };

                physicalState.buttons = buttons;
                physicalState.lt = pad.buttons[6] ? Math.round(pad.buttons[6].value * 255) : 0;
                physicalState.rt = pad.buttons[7] ? Math.round(pad.buttons[7].value * 255) : 0;
                physicalState.lx = axis(pad.axes[0]);
                physicalState.ly = axis(-(pad.axes[1] || 0));
                physicalState.rx = axis(pad.axes[2]);
                physicalState.ry = axis(-(pad.axes[3] || 0));
                composeAndSend();
            } else if (hadPhysicalPad) {
                hadPhysicalPad = false;
                Object.assign(physicalState, createNeutralState());
                composeAndSend();
            }

            physicalRaf = requestAnimationFrame(pollPhysicalGamepads);
        }

        // =====================================================================
        // 输入槽位注册、工具栏按钮与生命周期清理
        // =====================================================================

        const gamepadMode = ctx.input.registerMode(
            'virtual-gamepad',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    btn.setAttribute('aria-pressed', 'true');
                    resetAllInputs(false);

                    if (!overlayRoot || renderedLayoutId !== config.layout) {
                        rebuildOverlayLayout();
                    } else {
                        applyOverlayStyleState();
                    }

                    composeAndSend(true);
                    stopPhysicalPolling();
                    pollPhysicalGamepads();
                },
                onDeactivate() {
                    if (!enabled) return;
                    enabled = false;
                    btn.classList.remove('active');
                    btn.setAttribute('aria-pressed', 'false');
                    stopPhysicalPolling();
                    configModal.close();
                    resetAllInputs(false);
                    if (overlayRoot) {
                        overlayRoot.hidden = true;
                    }
                    disconnectGamepad();
                },
            },
            'gamepad'
        );

        ctx.services.register('gamepad:setVirtualOverlayVisible', (visible) => {
            const nextVal = Boolean(visible);
            ctx.storage.set('showOverlay', nextVal);
            applyConfig({ ...config, showOverlay: nextVal });
        });
        ctx.services.register('gamepad:openConfig', () => configModal.open());

        const btn = ctx.ui.addButton({
            id: 'virtualGamepadToggleBtn',
            onClick: () => gamepadMode.toggle(),
        });
        btn.setAttribute('aria-pressed', 'false');

        window.addEventListener('blur', () => resetAllInputs(true), { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetAllInputs(true);
            },
            { signal: ctx.signal }
        );

        ctx.onCleanup(() => {
            stopPhysicalPolling();
            if (overlayAbort) {
                overlayAbort.abort();
                overlayAbort = null;
            }
            if (enabled) {
                enabled = false;
                disconnectGamepad();
            }
        });
    },
});