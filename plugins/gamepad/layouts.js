// layouts.js

// Moonlight / XInput / Sunshine 统一物理键位掩码
export const GAMEPAD_BTN = Object.freeze({
    UP: 0x0001,
    DOWN: 0x0002,
    LEFT: 0x0004,
    RIGHT: 0x0008,
    START: 0x0010,       // Xbox Menu / PS Options / Switch +
    BACK: 0x0020,        // Xbox View / PS Create / Switch -
    L3: 0x0040,
    R3: 0x0080,
    LB: 0x0100,          // Xbox LB / PS L1 / Switch L
    RB: 0x0200,          // Xbox RB / PS R1 / Switch R
    HOME: 0x0400,        // Xbox Guide / PS Button / Switch HOME
    A: 0x1000,           // Physical Bottom (Xbox A / PS Cross / Switch B)
    B: 0x2000,           // Physical Right  (Xbox B / PS Circle / Switch A)
    X: 0x4000,           // Physical Left   (Xbox X / PS Square / Switch Y)
    Y: 0x8000,           // Physical Top    (Xbox Y / PS Triangle / Switch X)
    TOUCHPAD: 0x00100000, // PS Touchpad Click (Moonlight TOUCHPAD_FLAG)
    CAPTURE: 0x00200000,  // Switch Capture / Xbox Share (Moonlight MISC_FLAG)
    C: 0x00400000,        // Switch 2 C Button
});

// W3C Standard Gamepad 通用键位映射（0..16）
export const BASE_PHYSICAL_BTN_MAP = Object.freeze([
    [0, GAMEPAD_BTN.A],
    [1, GAMEPAD_BTN.B],
    [2, GAMEPAD_BTN.X],
    [3, GAMEPAD_BTN.Y],
    [4, GAMEPAD_BTN.LB],
    [5, GAMEPAD_BTN.RB],
    [8, GAMEPAD_BTN.BACK],
    [9, GAMEPAD_BTN.START],
    [10, GAMEPAD_BTN.L3],
    [11, GAMEPAD_BTN.R3],
    [12, GAMEPAD_BTN.UP],
    [13, GAMEPAD_BTN.DOWN],
    [14, GAMEPAD_BTN.LEFT],
    [15, GAMEPAD_BTN.RIGHT],
    [16, GAMEPAD_BTN.HOME],
]);

export const DEFAULT_CONFIG = Object.freeze({
    layout: 'xbox',
    showOverlay: true,
    floatingSticks: false,
    opacity: 0.88,
    scale: 1,
    deadzone: 0.08,
});

export const ICONS = Object.freeze({
    GEAR: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.03 7.03 0 0 0-1.63-.94l-.36-2.54a.49.49 0 0 0-.49-.42h-3.84a.49.49 0 0 0-.49.42l-.36 2.54c-.58.23-1.12.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.6.22l2.39-.96c.5.4 1.05.71 1.63.94l.36 2.54c.04.24.25.42.49.42h3.84c.24 0 .45-.18.49-.42l.36-2.54c.58-.23 1.12-.54 1.63-.94l2.39.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>`,
    HOME: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 4.3 3.8 11.4a.8.8 0 0 0 .52 1.4H6.5v6.4c0 .44.36.8.8.8h3.4v-4.6h2.6V20h3.4c.44 0 .8-.36.8-.8v-6.4h2.18a.8.8 0 0 0 .52-1.4L12 4.3z"/></svg>`,
    CAPTURE: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="5.5"/></svg>`,
    XBOX_VIEW: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="10" height="8" rx="1.5"/><path d="M10 12v6.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5H14"/></svg>`,
    XBOX_MENU: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/></svg>`,
    XBOX_GUIDE: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M7.5 7.8c2.8 2.1 6.2 5.4 9 8.4M16.5 7.8c-2.8 2.1-6.2 5.4-9 8.4"/></svg>`,
    SHARE: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4m0 0-4 4m4-4 4 4M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>`,
    PS_TRIANGLE: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round" aria-hidden="true"><path d="M12 5.5 19 17.5H5L12 5.5z"/></svg>`,
    PS_CIRCLE: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/></svg>`,
    PS_CROSS: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>`,
    PS_SQUARE: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>`,
    PS_CREATE: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 10 5 6m7 2V4m5 6 2-4"/></svg>`,
    PS_HOME: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><text x="12" y="16" text-anchor="middle" font-size="11" font-weight="800" font-family="system-ui, sans-serif">PS</text></svg>`,
});

/**
 * 三种手柄的声明式布局描述：
 * - leftOrder:  ['stick', 'dpad']（非对称）或 ['dpad', 'stick']（对称）
 * - rightOrder: ['face', 'stick']
 * - face:       top / left / right / bottom 对应的展示与物理位掩码
 */
export const GAMEPAD_LAYOUTS = Object.freeze({
    xbox: Object.freeze({
        id: 'xbox',
        name: 'Xbox',
        shortName: 'Xbox',
        tagline: 'Asymmetric sticks · ABXY',
        leftOrder: ['stick', 'dpad'],
        rightOrder: ['face', 'stick'],
        stickLabels: { left: 'LS', right: 'RS', l3: 'L3', r3: 'R3' },
        shoulders: {
            left: [
                { label: 'LT', className: 'gp-trigger', triggerKey: 'lt' },
                { label: 'LB', className: 'gp-shoulder', bit: GAMEPAD_BTN.LB },
            ],
            right: [
                { label: 'RB', className: 'gp-shoulder', bit: GAMEPAD_BTN.RB },
                { label: 'RT', className: 'gp-trigger', triggerKey: 'rt' },
            ],
        },
        face: {
            top:    { label: 'Y', bit: GAMEPAD_BTN.Y, className: 'gp-face--xbox-y' },
            left:   { label: 'X', bit: GAMEPAD_BTN.X, className: 'gp-face--xbox-x' },
            right:  { label: 'B', bit: GAMEPAD_BTN.B, className: 'gp-face--xbox-b' },
            bottom: { label: 'A', bit: GAMEPAD_BTN.A, className: 'gp-face--xbox-a' },
        },
        centerRows: [
            [
                { label: 'View', className: 'gp-sys-round', bit: GAMEPAD_BTN.BACK, icon: ICONS.XBOX_VIEW },
                { label: 'Xbox Guide', className: 'gp-sys-home gp-sys-home--xbox', bit: GAMEPAD_BTN.HOME, icon: ICONS.XBOX_GUIDE },
                { label: 'Menu', className: 'gp-sys-round', bit: GAMEPAD_BTN.START, icon: ICONS.XBOX_MENU },
            ],
            [
                { label: 'Share', className: 'gp-sys-pill', bit: GAMEPAD_BTN.CAPTURE, icon: ICONS.SHARE },
            ],
        ],
        extraPhysicalButtons: [[17, GAMEPAD_BTN.CAPTURE]],
    }),

    playstation: Object.freeze({
        id: 'playstation',
        name: 'PlayStation',
        shortName: 'PS',
        tagline: 'Symmetric sticks · △○×□ · Touchpad',
        leftOrder: ['dpad', 'stick'],
        rightOrder: ['face', 'stick'],
        stickLabels: { left: 'L', right: 'R', l3: 'L3', r3: 'R3' },
        shoulders: {
            left: [
                { label: 'L2', className: 'gp-trigger', triggerKey: 'lt' },
                { label: 'L1', className: 'gp-shoulder', bit: GAMEPAD_BTN.LB },
            ],
            right: [
                { label: 'R1', className: 'gp-shoulder', bit: GAMEPAD_BTN.RB },
                { label: 'R2', className: 'gp-trigger', triggerKey: 'rt' },
            ],
        },
        face: {
            top:    { label: 'Triangle', bit: GAMEPAD_BTN.Y, className: 'gp-face--ps-tri', icon: ICONS.PS_TRIANGLE },
            left:   { label: 'Square',   bit: GAMEPAD_BTN.X, className: 'gp-face--ps-sq',  icon: ICONS.PS_SQUARE },
            right:  { label: 'Circle',   bit: GAMEPAD_BTN.B, className: 'gp-face--ps-cir', icon: ICONS.PS_CIRCLE },
            bottom: { label: 'Cross',    bit: GAMEPAD_BTN.A, className: 'gp-face--ps-crs', icon: ICONS.PS_CROSS },
        },
        centerRows: [
            [
                { label: 'Create', className: 'gp-sys-pill', bit: GAMEPAD_BTN.BACK, icon: ICONS.PS_CREATE },
                { label: 'Touchpad', className: 'gp-sys-touchpad', bit: GAMEPAD_BTN.TOUCHPAD },
                { label: 'Options', className: 'gp-sys-pill', bit: GAMEPAD_BTN.START, icon: ICONS.XBOX_MENU },
            ],
            [
                { label: 'PS Home', className: 'gp-sys-home gp-sys-home--ps', bit: GAMEPAD_BTN.HOME, icon: ICONS.PS_HOME },
            ],
        ],
        extraPhysicalButtons: [[17, GAMEPAD_BTN.TOUCHPAD]],
    }),

    switch: Object.freeze({
        id: 'switch',
        name: 'Switch Pro 2',
        shortName: 'Switch',
        tagline: 'Asymmetric sticks · Nintendo ABXY · C',
        leftOrder: ['stick', 'dpad'],
        rightOrder: ['face', 'stick'],
        stickLabels: { left: 'L', right: 'R', l3: 'L3', r3: 'R3' },
        shoulders: {
            left: [
                { label: 'ZL', className: 'gp-trigger', triggerKey: 'lt' },
                { label: 'L', className: 'gp-shoulder', bit: GAMEPAD_BTN.LB },
            ],
            right: [
                { label: 'R', className: 'gp-shoulder', bit: GAMEPAD_BTN.RB },
                { label: 'ZR', className: 'gp-trigger', triggerKey: 'rt' },
            ],
        },
        face: {
            top:    { label: 'X', bit: GAMEPAD_BTN.Y, className: '' },
            left:   { label: 'Y', bit: GAMEPAD_BTN.X, className: '' },
            right:  { label: 'A', bit: GAMEPAD_BTN.B, className: 'gp-face--switch-confirm' },
            bottom: { label: 'B', bit: GAMEPAD_BTN.A, className: '' },
        },
        centerRows: [
            [
                { label: '-', className: 'gp-sys-round gp-sys-symbol', bit: GAMEPAD_BTN.BACK },
                { label: '+', className: 'gp-sys-round gp-sys-symbol', bit: GAMEPAD_BTN.START },
            ],
            [
                { label: 'Capture', className: 'gp-sys-square', bit: GAMEPAD_BTN.CAPTURE, icon: ICONS.CAPTURE },
                { label: 'HOME', className: 'gp-sys-home gp-sys-home--switch', bit: GAMEPAD_BTN.HOME, icon: ICONS.HOME },
                { label: 'C', className: 'gp-sys-square gp-sys-c', bit: GAMEPAD_BTN.C },
            ],
        ],
        extraPhysicalButtons: [[17, GAMEPAD_BTN.CAPTURE]],
    }),
});

export const GAMEPAD_LAYOUT_LIST = Object.freeze([
    GAMEPAD_LAYOUTS.xbox,
    GAMEPAD_LAYOUTS.playstation,
    GAMEPAD_LAYOUTS.switch,
]);

/**
 * @typedef {'xbox' | 'playstation' | 'switch'} GamepadLayoutId
 *
 * @typedef {Object} GamepadConfig
 * @property {GamepadLayoutId} layout
 * @property {boolean} showOverlay
 * @property {boolean} floatingSticks
 * @property {number} opacity
 * @property {number} scale
 * @property {number} deadzone
 */

/**
 * 读取并校验完整配置对象
 * @param {Record<string, any> | null | undefined} [raw]
 * @returns {GamepadConfig}
 */
export function resolveGamepadConfig(raw = {}) {
    const layout = raw?.layout && GAMEPAD_LAYOUTS[raw.layout] ? raw.layout : DEFAULT_CONFIG.layout;
    const floatingSticks = raw?.floatingSticks !== undefined ? Boolean(raw.floatingSticks) : DEFAULT_CONFIG.floatingSticks;
    const showOverlay = raw?.showOverlay !== undefined ? Boolean(raw.showOverlay) : DEFAULT_CONFIG.showOverlay;
    const clampNum = (val, min, max, fallback) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };

    return {
        layout,
        floatingSticks,
        showOverlay,
        opacity: clampNum(raw?.opacity, 0.25, 1, DEFAULT_CONFIG.opacity),
        scale: clampNum(raw?.scale, 0.75, 1.25, DEFAULT_CONFIG.scale),
        deadzone: clampNum(raw?.deadzone, 0.02, 0.25, DEFAULT_CONFIG.deadzone),
    };
}