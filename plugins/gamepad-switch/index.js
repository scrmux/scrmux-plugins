// index.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import GAMEPAD_CSS from './style.css';

// Moonlight / XInput physical-position button bitmasks
const SWITCH_BTN = Object.freeze({
    UP: 0x0001,
    DOWN: 0x0002,
    LEFT: 0x0004,
    RIGHT: 0x0008,
    START: 0x0010,       // Switch +
    BACK: 0x0020,        // Switch -
    L3: 0x0040,
    R3: 0x0080,
    LB: 0x0100,          // Switch L
    RB: 0x0200,          // Switch R
    HOME: 0x0400,        // Switch HOME
    A: 0x1000,           // Physical Bottom (Switch B)
    B: 0x2000,           // Physical Right  (Switch A)
    X: 0x4000,           // Physical Left   (Switch Y)
    Y: 0x8000,           // Physical Top    (Switch X)
    CAPTURE: 0x00200000, // Misc / Switch Capture
    C: 0x00400000,       // Switch 2 C button
});

const PHYSICAL_BTN_MAP = [
    [0, SWITCH_BTN.A],
    [1, SWITCH_BTN.B],
    [2, SWITCH_BTN.X],
    [3, SWITCH_BTN.Y],
    [4, SWITCH_BTN.LB],
    [5, SWITCH_BTN.RB],
    [8, SWITCH_BTN.BACK],
    [9, SWITCH_BTN.START],
    [10, SWITCH_BTN.L3],
    [11, SWITCH_BTN.R3],
    [12, SWITCH_BTN.UP],
    [13, SWITCH_BTN.DOWN],
    [14, SWITCH_BTN.LEFT],
    [15, SWITCH_BTN.RIGHT],
    [16, SWITCH_BTN.HOME],
    [17, SWITCH_BTN.CAPTURE],
];

const HOME_ICON_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 4.3 3.8 11.4a.8.8 0 0 0 .52 1.4H6.5v6.4c0 .44.36.8.8.8h3.4v-4.6h2.6V20h3.4c.44 0 .8-.36.8-.8v-6.4h2.18a.8.8 0 0 0 .52-1.4L12 4.3z"/></svg>`;
const CAPTURE_ICON_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="5.5"/></svg>`;


export default definePlugin({
    id: 'scrmux.official.gamepad-switch',

    setup(ctx) {
        let enabled = false;
        let physicalRaf = null;
        let lastPhysicalSig = '';
        let overlayRoot = null;
        const stickResetters = [];
        const buttonResetters = [];

        const padState = {
            controllerNumber: 0,
            activeMask: 0x01,
            buttons: 0,
            lt: 0,
            rt: 0,
            lx: 0,
            ly: 0,
            rx: 0,
            ry: 0,
        };

        function resetInputsToNeutral(sendNow = true) {
            padState.buttons = 0;
            padState.lt = 0;
            padState.rt = 0;
            padState.lx = 0;
            padState.ly = 0;
            padState.rx = 0;
            padState.ry = 0;
            lastPhysicalSig = '';

            for (const resetStick of stickResetters) {
                resetStick();
            }
            for (const resetBtn of buttonResetters) {
                resetBtn();
            }

            if (sendNow && enabled) {
                ctx.net.sendGamepad(padState);
            }
        }

        function sendGamepadState() {
            if (!enabled) return;
            ctx.net.sendGamepad(padState);
        }

        function disconnectGamepad() {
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

        function bindPadButton(el, bit, triggerKey) {
            const activePointers = new Set();

            const resetVisual = () => {
                activePointers.clear();
                el.classList.remove('active');
            };
            buttonResetters.push(resetVisual);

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
                    if (bit) padState.buttons |= bit;
                    if (triggerKey) padState[triggerKey] = 255;
                    sendGamepadState();
                }
            };

            const onUp = (e) => {
                if (!activePointers.delete(e.pointerId)) return;
                e.preventDefault();
                e.stopPropagation();
                if (activePointers.size === 0) {
                    el.classList.remove('active');
                    if (bit) padState.buttons &= ~bit;
                    if (triggerKey) padState[triggerKey] = 0;
                    sendGamepadState();
                }
            };

            el.addEventListener('pointerdown', onDown, { signal: ctx.signal });
            el.addEventListener('pointerup', onUp, { signal: ctx.signal });
            el.addEventListener('pointercancel', onUp, { signal: ctx.signal });
            el.addEventListener('lostpointercapture', onUp, { signal: ctx.signal });
            el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal: ctx.signal });
        }

        function makePadBtn(label, className, bit, triggerKey, htmlIcon = '') {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `switch-pad-btn ${className || ''}`.trim();
            if (htmlIcon) {
                b.innerHTML = htmlIcon;
                b.setAttribute('aria-label', label);
                b.title = label;
            } else {
                b.textContent = label;
            }
            bindPadButton(b, bit, triggerKey);
            return b;
        }

        function makeStick(isLeft) {
            const base = document.createElement('div');
            base.className = `switch-stick-base ${isLeft ? 'switch-stick-base--left' : 'switch-stick-base--right'}`;
            const knob = document.createElement('div');
            knob.className = 'switch-stick-knob';
            knob.textContent = isLeft ? 'L' : 'R';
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
                // GameStream / XInput Y axis is positive UP
                const ny = Math.round((-dy / maxDist) * 32767);
                if (isLeft) {
                    padState.lx = nx;
                    padState.ly = ny;
                } else {
                    padState.rx = nx;
                    padState.ry = ny;
                }
                sendGamepadState();
            };

            const resetVisualAndAxis = () => {
                activePointerId = null;
                base.classList.remove('active');
                knob.style.transform = 'translate(-50%, -50%)';
                if (isLeft) {
                    padState.lx = 0;
                    padState.ly = 0;
                } else {
                    padState.rx = 0;
                    padState.ry = 0;
                }
            };

            const resetAndSend = () => {
                resetVisualAndAxis();
                sendGamepadState();
            };

            stickResetters.push(resetVisualAndAxis);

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
                { signal: ctx.signal }
            );

            base.addEventListener(
                'pointermove',
                (e) => {
                    if (e.pointerId !== activePointerId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    update(e.clientX, e.clientY);
                },
                { signal: ctx.signal }
            );

            const onEnd = (e) => {
                if (e.pointerId !== activePointerId) return;
                e.preventDefault();
                e.stopPropagation();
                resetAndSend();
            };
            base.addEventListener('pointerup', onEnd, { signal: ctx.signal });
            base.addEventListener('pointercancel', onEnd, { signal: ctx.signal });
            base.addEventListener('lostpointercapture', onEnd, { signal: ctx.signal });
            base.addEventListener('contextmenu', (e) => e.preventDefault(), { signal: ctx.signal });

            return base;
        }

        function buildVirtualGamepadOverlay() {
            if (overlayRoot) return overlayRoot;

            ctx.ui.injectStyle(GAMEPAD_CSS);
            // 挂载到 #screen-container 内，进入全屏时虚拟手柄仍正常显示
            const root = ctx.ui.createOverlay('switch-virtual-gamepad');
            root.style.cssText = '';

            // Left Side (Switch 2 Pro): ZL/L -> Left Stick (+ L3) -> D-Pad
            const leftSide = document.createElement('div');
            leftSide.className = 'switch-pad-side switch-pad-side--left';

            const leftShoulders = document.createElement('div');
            leftShoulders.className = 'switch-pad-row';
            leftShoulders.appendChild(makePadBtn('ZL', 'switch-pad-trigger', 0, 'lt'));
            leftShoulders.appendChild(makePadBtn('L', 'switch-pad-shoulder', SWITCH_BTN.LB));

            const leftStickRow = document.createElement('div');
            leftStickRow.className = 'switch-pad-stick-row';
            leftStickRow.appendChild(makeStick(true));
            leftStickRow.appendChild(makePadBtn('L3', 'switch-pad-click', SWITCH_BTN.L3));

            const dpadWrap = document.createElement('div');
            dpadWrap.className = 'switch-pad-lower-left';
            const dpad = document.createElement('div');
            dpad.className = 'switch-dpad';
            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn('▲', 'switch-dpad-up', SWITCH_BTN.UP));
            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn('◀', 'switch-dpad-left', SWITCH_BTN.LEFT));
            const dpadCenter = document.createElement('div');
            dpadCenter.className = 'switch-dpad-center';
            dpad.appendChild(dpadCenter);
            dpad.appendChild(makePadBtn('▶', 'switch-dpad-right', SWITCH_BTN.RIGHT));
            dpad.appendChild(document.createElement('div'));
            dpad.appendChild(makePadBtn('▼', 'switch-dpad-down', SWITCH_BTN.DOWN));
            dpad.appendChild(document.createElement('div'));
            dpadWrap.appendChild(dpad);

            leftSide.appendChild(leftShoulders);
            leftSide.appendChild(leftStickRow);
            leftSide.appendChild(dpadWrap);

            // Center Cluster (Switch 2 Pro): Top (- / +), Bottom (Capture / HOME / C)
            const centerGroup = document.createElement('div');
            centerGroup.className = 'switch-pad-center';

            const centerTop = document.createElement('div');
            centerTop.className = 'switch-pad-row';
            centerTop.appendChild(makePadBtn('−', 'switch-pad-sys-minus', SWITCH_BTN.BACK));
            centerTop.appendChild(makePadBtn('+', 'switch-pad-sys-plus', SWITCH_BTN.START));

            const centerBottom = document.createElement('div');
            centerBottom.className = 'switch-pad-row';
            centerBottom.appendChild(makePadBtn('Capture', 'switch-pad-sys-capture', SWITCH_BTN.CAPTURE, null, CAPTURE_ICON_SVG));
            centerBottom.appendChild(makePadBtn('HOME', 'switch-pad-sys-home', SWITCH_BTN.HOME, null, HOME_ICON_SVG));
            centerBottom.appendChild(makePadBtn('C', 'switch-pad-sys-c', SWITCH_BTN.C));

            centerGroup.appendChild(centerTop);
            centerGroup.appendChild(centerBottom);

            // Right Side (Switch 2 Pro): R/ZR -> Nintendo ABXY -> Right Stick (+ R3)
            const rightSide = document.createElement('div');
            rightSide.className = 'switch-pad-side switch-pad-side--right';

            const rightShoulders = document.createElement('div');
            rightShoulders.className = 'switch-pad-row';
            rightShoulders.appendChild(makePadBtn('R', 'switch-pad-shoulder', SWITCH_BTN.RB));
            rightShoulders.appendChild(makePadBtn('ZR', 'switch-pad-trigger', 0, 'rt'));

            // Nintendo physical labels mapped to standard Moonlight/Xbox protocol positions
            // (matches backend gamepad_layout=nintendo)
            const abxy = document.createElement('div');
            abxy.className = 'switch-pad-abxy';
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn('X', '', SWITCH_BTN.Y));                // Top
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn('Y', '', SWITCH_BTN.X));                // Left
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn('A', 'switch-btn-confirm', SWITCH_BTN.B));  // Right
            abxy.appendChild(document.createElement('div'));
            abxy.appendChild(makePadBtn('B', '', SWITCH_BTN.A));                // Bottom
            abxy.appendChild(document.createElement('div'));

            const rightStickWrap = document.createElement('div');
            rightStickWrap.className = 'switch-pad-stick-row switch-pad-lower-right';
            rightStickWrap.appendChild(makePadBtn('R3', 'switch-pad-click', SWITCH_BTN.R3));
            rightStickWrap.appendChild(makeStick(false));

            rightSide.appendChild(rightShoulders);
            rightSide.appendChild(abxy);
            rightSide.appendChild(rightStickWrap);

            root.appendChild(leftSide);
            root.appendChild(centerGroup);
            root.appendChild(rightSide);

            overlayRoot = root;
            return root;
        }

        function stopPhysicalPolling() {
            if (physicalRaf !== null) {
                cancelAnimationFrame(physicalRaf);
                physicalRaf = null;
            }
        }

        function pollPhysicalGamepads() {
            if (!enabled) return;
            if (typeof navigator.getGamepads === 'function') {
                const pads = navigator.getGamepads();
                const pad = pads && pads[0];
                if (pad && pad.connected) {
                    let buttons = 0;
                    for (const [idx, flag] of PHYSICAL_BTN_MAP) {
                        if (pad.buttons[idx] && pad.buttons[idx].pressed) {
                            buttons |= flag;
                        }
                    }
                    const lt = pad.buttons[6] ? Math.round(pad.buttons[6].value * 255) : 0;
                    const rt = pad.buttons[7] ? Math.round(pad.buttons[7].value * 255) : 0;
                    const axis = (v) =>
                        Math.abs(v || 0) < 0.08
                            ? 0
                            : Math.round(Math.max(-1, Math.min(1, v)) * 32767);
                    const lx = axis(pad.axes[0]);
                    const ly = axis(-(pad.axes[1] || 0));
                    const rx = axis(pad.axes[2]);
                    const ry = axis(-(pad.axes[3] || 0));

                    const sig = `${buttons},${lt},${rt},${lx},${ly},${rx},${ry}`;
                    if (sig !== lastPhysicalSig) {
                        lastPhysicalSig = sig;
                        padState.buttons = buttons;
                        padState.lt = lt;
                        padState.rt = rt;
                        padState.lx = lx;
                        padState.ly = ly;
                        padState.rx = rx;
                        padState.ry = ry;
                        sendGamepadState();
                    }
                }
            }
            physicalRaf = requestAnimationFrame(pollPhysicalGamepads);
        }

        // 1. 注册到 'gamepad' 互斥槽位
        const gamepadMode = ctx.input.registerMode(
            'gamestream',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    btn.setAttribute('aria-pressed', 'true');
                    padState.activeMask = 0x01;
                    resetInputsToNeutral(false);

                    const overlay = buildVirtualGamepadOverlay();
                    overlay.hidden = false;

                    sendGamepadState();
                    stopPhysicalPolling();
                    pollPhysicalGamepads();
                },
                onDeactivate() {
                    if (!enabled) return;
                    enabled = false;
                    btn.classList.remove('active');
                    btn.setAttribute('aria-pressed', 'false');
                    stopPhysicalPolling();
                    resetInputsToNeutral(false);
                    if (overlayRoot) {
                        overlayRoot.hidden = true;
                    }
                    disconnectGamepad();
                },
            },
            'gamepad'
        );

        // 2. 暴露服务接口
        // ctx.services.register('switch-gamepad:setVirtualOverlayVisible', (visible) => {
        //     if (!overlayRoot) buildVirtualGamepadOverlay();
        //     overlayRoot.hidden = !visible;
        // });

        // 3. 认领工具栏按钮
        const btn = ctx.ui.addButton({
            id: 'switchGamepadToggleBtn',
            onClick: () => gamepadMode.toggle(),
        });
        btn.setAttribute('aria-pressed', 'false');

        // 切后台或失焦时自动归中
        window.addEventListener('blur', () => resetInputsToNeutral(true), { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetInputsToNeutral(true);
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载兜底
        ctx.onCleanup(() => {
            stopPhysicalPolling();
            if (enabled) {
                enabled = false;
                disconnectGamepad();
            }
        });
    },
});