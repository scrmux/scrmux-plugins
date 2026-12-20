// plugins/keep-awake/engine.js
import { INPUT_ACTION } from '@scrmux/sdk';


/**
 * @typedef {'mouse' | 'key' | 'none'} RemoteKeepAliveMode
 *
 * @typedef {Object} KeepAwakeConfig
 * @property {boolean} enableWakeLock
 * @property {RemoteKeepAliveMode} remoteMode
 * @property {number} intervalSec
 * @property {number} durationMin
 * @property {boolean} smartIdle
 * @property {number} keyCode
 * @property {boolean} stopOnDisconnect
 */

/** @type {Readonly<KeepAwakeConfig>} */
const DEFAULT_CONFIG = Object.freeze({
    enableWakeLock: true,
    remoteMode: 'mouse', // 'mouse' | 'key' | 'none'
    intervalSec: 45,
    durationMin: 60,     // 0 = 不限时
    smartIdle: true,
    keyCode: 16,
    stopOnDisconnect: true,
});

function clampNum(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * 防休眠与远端保活核心状态机（无 DOM 依赖）
 */
export class KeepAwakeEngine {
    /**
     * @param {{
     *   net: any,
     *   session: any,
     *   signal: AbortSignal,
     *   onAutoStop?: (reason: 'expired' | 'disconnected') => void,
     * }} deps
     */
    constructor({ net, session, signal, onAutoStop = null }) {
        this.net = net;
        this.session = session;
        this.signal = signal;
        this.onAutoStop = onAutoStop;

        /** @type {KeepAwakeConfig} */
        this.config = { ...DEFAULT_CONFIG };

        this.active = false;
        this.startedAt = null;
        this.expiresAt = null;
        this.lastActivityAt = Date.now();
        this.lastPulseAt = null;
        this.pulseCount = 0;

        /** @type {WakeLockSentinel | null} */
        this.wakeLockSentinel = null;
        /** @type {'idle' | 'active' | 'suspended' | 'unsupported' | 'error'} */
        this.wakeLockStatus = this.isWakeLockSupported() ? 'idle' : 'unsupported';
        this.wakeLockError = '';

        this.tickTimer = null;
        this.pendingPulseTimer = null;
        /** @type {number | null} */
        this.pendingKeyDown = null;

        /** @type {Set<(snapshot: any) => void>} */
        this.listeners = new Set();

        this.#bindGlobalListeners();
    }

    isWakeLockSupported() {
        return (
            typeof navigator !== 'undefined' &&
            'wakeLock' in navigator &&
            typeof navigator.wakeLock?.request === 'function'
        );
    }

    /**
     * @param {Partial<KeepAwakeConfig>} patch
     */
    updateConfig(patch) {
        if (!patch || typeof patch !== 'object') return;
        const prev = { ...this.config };

        if (patch.enableWakeLock !== undefined) {
            this.config.enableWakeLock = Boolean(patch.enableWakeLock);
        }
        if (['mouse', 'key', 'none'].includes(patch.remoteMode)) {
            this.config.remoteMode = patch.remoteMode;
        }
        if (patch.intervalSec !== undefined) {
            this.config.intervalSec = clampNum(patch.intervalSec, 5, 600, DEFAULT_CONFIG.intervalSec);
        }
        if (patch.durationMin !== undefined) {
            this.config.durationMin = clampNum(patch.durationMin, 0, 1440, DEFAULT_CONFIG.durationMin);
        }
        if (patch.smartIdle !== undefined) {
            this.config.smartIdle = Boolean(patch.smartIdle);
        }
        if (patch.keyCode !== undefined) {
            this.config.keyCode = clampNum(patch.keyCode, 1, 65535, DEFAULT_CONFIG.keyCode);
        }
        if (patch.stopOnDisconnect !== undefined) {
            this.config.stopOnDisconnect = Boolean(patch.stopOnDisconnect);
        }

        if (this.active) {
            // 运行中切换 Wake Lock 开关时实时生效
            if (prev.enableWakeLock !== this.config.enableWakeLock) {
                if (this.config.enableWakeLock) {
                    this.#acquireWakeLock();
                } else {
                    this.#releaseWakeLock();
                }
            }
            // 运行中调整倒计时长时从当前时刻重新计时
            if (patch.durationMin !== undefined && prev.durationMin !== this.config.durationMin) {
                this.expiresAt = this.config.durationMin > 0
                    ? Date.now() + this.config.durationMin * 60 * 1000
                    : null;
            }
        }

        this.#emit();
    }

    async start(durationMin = this.config.durationMin) {
        if (this.signal?.aborted) return;

        this.config.durationMin = clampNum(durationMin, 0, 1440, this.config.durationMin);
        const now = Date.now();

        this.active = true;
        this.startedAt = now;
        this.lastActivityAt = now;
        this.lastPulseAt = null;
        this.pulseCount = 0;
        this.expiresAt = this.config.durationMin > 0
            ? now + this.config.durationMin * 60 * 1000
            : null;

        this.#startTickLoop();
        if (this.config.enableWakeLock) {
            await this.#acquireWakeLock();
        } else {
            await this.#releaseWakeLock();
        }

        this.#emit();
    }

    /**
     * @param {'manual' | 'expired' | 'disconnected' | 'cleanup'} [reason]
     */
    async stop(reason = 'manual') {
        const wasActive = this.active;
        this.active = false;
        this.expiresAt = null;
        this.startedAt = null;

        this.#stopTickLoop();
        this.#flushPendingPulse();
        await this.#releaseWakeLock();

        this.#emit();

        if (wasActive && (reason === 'expired' || reason === 'disconnected')) {
            this.onAutoStop?.(reason);
        }
    }

    toggle() {
        return this.active ? this.stop('manual') : this.start();
    }

    /**
     * 立即触发一次远端保活测试（不影响定时状态）
     */
    triggerPulseNow() {
        if (this.config.remoteMode === 'none') return false;
        return this.#sendKeepAlivePulse();
    }

    subscribe(listener) {
        if (typeof listener !== 'function') return () => { };
        this.listeners.add(listener);
        listener(this.getSnapshot());
        return () => this.listeners.delete(listener);
    }

    getSnapshot() {
        const now = Date.now();
        const remainingMs = this.active && this.expiresAt !== null
            ? Math.max(0, this.expiresAt - now)
            : null;

        let nextPulseInSec = null;
        if (this.active && this.config.remoteMode !== 'none') {
            const base = this.#getIdleReferenceTime();
            const elapsedMs = now - base;
            nextPulseInSec = Math.max(0, Math.ceil((this.config.intervalSec * 1000 - elapsedMs) / 1000));
        }

        return {
            active: this.active,
            config: { ...this.config },
            wakeLockSupported: this.isWakeLockSupported(),
            wakeLockStatus: this.wakeLockStatus,
            wakeLockError: this.wakeLockError,
            remainingMs,
            pulseCount: this.pulseCount,
            lastPulseAt: this.lastPulseAt,
            nextPulseInSec,
            sessionStreaming: this.#isSessionStreaming(),
        };
    }

    destroy() {
        this.stop('cleanup');
        this.listeners.clear();
    }

    // =========================================================================
    // 内部实现
    // =========================================================================

    #bindGlobalListeners() {
        const opts = { passive: true, capture: true, signal: this.signal };
        const markActivity = () => {
            if (this.active) {
                this.lastActivityAt = Date.now();
            }
        };

        window.addEventListener('pointerdown', markActivity, opts);
        window.addEventListener('keydown', markActivity, opts);
        window.addEventListener('wheel', markActivity, opts);

        // 页面从后台切回前台时自动重新申请 Wake Lock
        document.addEventListener(
            'visibilitychange',
            () => {
                if (!this.active || !this.config.enableWakeLock) return;
                if (document.visibilityState === 'visible' && !this.wakeLockSentinel) {
                    this.#acquireWakeLock();
                }
            },
            { signal: this.signal }
        );

        // 会话断开时自动收尾
        this.session.onStateChange(
            ({ state }) => {
                if (this.active && this.config.stopOnDisconnect && (state === 'idle' || state === 'no-signal')) {
                    this.stop('disconnected');
                } else {
                    this.#emit();
                }
            },
            { immediate: false }
        );
    }

    #isSessionStreaming() {
        const state = this.session.getState()?.state;
        return state === 'streaming' || state === 'connected';
    }

    #getIdleReferenceTime() {
        const startRef = this.startedAt ?? Date.now();
        const pulseRef = this.lastPulseAt ?? startRef;
        return this.config.smartIdle ? Math.max(this.lastActivityAt, pulseRef) : pulseRef;
    }

    #startTickLoop() {
        this.#stopTickLoop();
        this.tickTimer = window.setInterval(() => this.#tick(), 1000);
    }

    #stopTickLoop() {
        if (this.tickTimer !== null) {
            clearInterval(this.tickTimer);
            this.tickTimer = null;
        }
    }

    #tick() {
        if (!this.active) return;

        const now = Date.now();
        if (this.expiresAt !== null && now >= this.expiresAt) {
            this.stop('expired');
            return;
        }

        if (this.config.remoteMode !== 'none' && this.#isSessionStreaming()) {
            const refTime = this.#getIdleReferenceTime();
            if (now - refTime >= this.config.intervalSec * 1000) {
                this.#sendKeepAlivePulse();
            }
        }

        this.#emit();
    }

    #sendKeepAlivePulse() {
        if (!this.#isSessionStreaming()) return false;
        this.#flushPendingPulse();

        try {
            if (this.config.remoteMode === 'mouse') {
                // 相对移动 +1px 后在 50ms 内回移 -1px，不产生光标漂移
                this.net.sendMouse(INPUT_ACTION.MOVE, 1, 0, 0, 0, 0);
                this.pendingPulseTimer = window.setTimeout(() => {
                    this.pendingPulseTimer = null;
                    if (!this.signal?.aborted && this.#isSessionStreaming()) {
                        try {
                            this.net.sendMouse(INPUT_ACTION.MOVE, -1, 0, 0, 0, 0);
                        } catch {
                            // ignore
                        }
                    }
                }, 50);
            } else if (this.config.remoteMode === 'key') {
                const code = this.config.keyCode;
                this.net.sendKeyboard(INPUT_ACTION.DOWN, code, 0, 0);
                this.pendingKeyDown = code;
                this.pendingPulseTimer = window.setTimeout(() => {
                    this.pendingPulseTimer = null;
                    this.#releasePendingKey();
                }, 40);
            } else {
                return false;
            }

            this.lastPulseAt = Date.now();
            this.pulseCount += 1;
            this.#emit();
            return true;
        } catch (err) {
            console.warn('[keep-awake] Failed to send keep-alive packet:', err);
            return false;
        }
    }

    #releasePendingKey() {
        if (this.pendingKeyDown === null) return;
        const code = this.pendingKeyDown;
        this.pendingKeyDown = null;
        try {
            this.net.sendKeyboard(INPUT_ACTION.UP, code, 0, 0);
        } catch {
            // ignore
        }
    }

    #flushPendingPulse() {
        if (this.pendingPulseTimer !== null) {
            clearTimeout(this.pendingPulseTimer);
            this.pendingPulseTimer = null;
        }
        // 确保不会残留未抬起的按键
        this.#releasePendingKey();
    }

    async #acquireWakeLock() {
        if (!this.isWakeLockSupported()) {
            this.wakeLockStatus = 'unsupported';
            this.wakeLockError = 'Browser unsupported or requires HTTPS';
            this.#emit();
            return;
        }
        if (this.wakeLockSentinel) {
            this.wakeLockStatus = 'active';
            this.#emit();
            return;
        }
        if (document.visibilityState !== 'visible') {
            this.wakeLockStatus = 'suspended';
            this.#emit();
            return;
        }

        try {
            const sentinel = await navigator.wakeLock.request('screen');
            if (!this.active || !this.config.enableWakeLock || this.signal?.aborted) {
                sentinel.release().catch(() => { });
                return;
            }

            this.wakeLockSentinel = sentinel;
            this.wakeLockStatus = 'active';
            this.wakeLockError = '';

            sentinel.addEventListener('release', () => {
                if (this.wakeLockSentinel === sentinel) {
                    this.wakeLockSentinel = null;
                    this.wakeLockStatus = this.active && this.config.enableWakeLock ? 'suspended' : 'idle';
                    this.#emit();
                }
            });
        } catch (err) {
            this.wakeLockSentinel = null;
            this.wakeLockStatus = 'error';
            this.wakeLockError = err?.message || String(err);
        }

        this.#emit();
    }

    async #releaseWakeLock() {
        const sentinel = this.wakeLockSentinel;
        this.wakeLockSentinel = null;
        if (sentinel) {
            try {
                await sentinel.release();
            } catch {
                // ignore
            }
        }
        this.wakeLockStatus = this.isWakeLockSupported() ? 'idle' : 'unsupported';
        this.wakeLockError = '';
    }

    #emit() {
        const snapshot = this.getSnapshot();
        for (const fn of Array.from(this.listeners)) {
            try {
                fn(snapshot);
            } catch (err) {
                console.error('[keep-awake] Subscriber error:', err);
            }
        }
    }
}