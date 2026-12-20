// plugins/snippets/sender.js
import { INPUT_ACTION } from '@scrmux/sdk';

/** 对齐宿主的 Android Keycode (keyboard.js: Enter = 66) */
export const KEYCODE_ENTER = 66;

const MAX_TEXT_PACKET_BYTES = 4096;
const textEncoder = new TextEncoder();

/**
 * 判断字符串是否为单行可打印 ASCII（含 Tab，不含换行及非 ASCII 字符）
 * @param {string} text
 * @returns {boolean}
 */
export function isSingleLineAscii(text) {
    return !/[^\x20-\x7e\t]/.test(text);
}

/**
 * 判断是否包含非 ASCII 字符（含中文/日文/Emoji）
 * @param {string} text
 * @returns {boolean}
 */
export function hasNonAscii(text) {
    return /[^\x00-\x7f]/.test(text);
}

/**
 * 探测远端设备是否支持剪贴板能力
 * @param {any} net
 * @returns {boolean}
 */
export function detectRemoteClipboardSupport(net) {
    const caps = typeof net?.getCapabilities === 'function' ? net.getCapabilities() : null;
    if (!caps) return false;

    // 若你的 capability.js 使用特定能力位名，请在此对齐
    if (typeof caps.checkAbility === 'function') {
        if (caps.checkAbility('clipboard') || caps.checkAbility('CLIPBOARD')) {
            return true;
        }
    }
    if (typeof caps.checkPlatform === 'function') {
        return Boolean(caps.checkPlatform('android'));
    }
    return false;
}

/**
 * 按 Unicode 码点与 UTF-8 字节上限切分长文本，避免拆坏代理对或超过单包上限
 * @param {string} line
 * @param {number} maxChars
 * @returns {string[]}
 */
function chunkLine(line, maxChars) {
    if (!line) return [];
    const chars = Array.from(line);
    const chunks = [];
    let current = '';
    let currentBytes = 0;

    for (const ch of chars) {
        const chBytes = textEncoder.encode(ch).byteLength;
        if (
            current.length > 0 &&
            (current.length >= maxChars || currentBytes + chBytes > MAX_TEXT_PACKET_BYTES)
        ) {
            chunks.push(current);
            current = ch;
            currentBytes = chBytes;
        } else {
            current += ch;
            currentBytes += chBytes;
        }
    }
    if (current.length > 0) {
        chunks.push(current);
    }
    return chunks;
}

function clampNum(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * @typedef {Object} SenderOptions
 * @property {number} chunkSize
 * @property {number} chunkDelayMs
 * @property {number} pasteEnterDelayMs
 *
 * @typedef {Object} SendResult
 * @property {boolean} ok
 * @property {'text' | 'clipboard' | null} channel
 * @property {boolean} [nonAsciiWarn]
 * @property {'empty' | 'not_streaming' | 'clipboard_unsupported' | 'aborted' | 'error'} [reason]
 * @property {string} [error]
 */

/**
 * 文本与剪贴板发送调度器（串行排队、长文本分块节流、卸载时自动补发 Enter UP）
 */
export class TextSender {
    /**
     * @param {{
     *   net: any,
     *   session: any,
     *   signal: AbortSignal,
     * }} deps
     */
    constructor({ net, session, signal }) {
        this.net = net;
        this.session = session;
        this.signal = signal;

        /** @type {SenderOptions} */
        this.options = {
            chunkSize: 64,
            chunkDelayMs: 15,
            pasteEnterDelayMs: 120,
        };

        /** @type {Promise<void>} */
        this.queue = Promise.resolve();
        this.enterPressed = false;
        /** @type {Set<number>} */
        this.timers = new Set();
    }

    /**
     * @param {Partial<SenderOptions>} patch
     */
    updateOptions(patch) {
        if (!patch || typeof patch !== 'object') return;
        if (patch.chunkSize !== undefined) {
            this.options.chunkSize = clampNum(patch.chunkSize, 16, 512, 64);
        }
        if (patch.chunkDelayMs !== undefined) {
            this.options.chunkDelayMs = clampNum(patch.chunkDelayMs, 0, 200, 15);
        }
        if (patch.pasteEnterDelayMs !== undefined) {
            this.options.pasteEnterDelayMs = clampNum(patch.pasteEnterDelayMs, 30, 1000, 120);
        }
    }

    isStreaming() {
        const state = this.session.getState()?.state;
        return state === 'streaming' || state === 'connected';
    }

    canUseClipboard() {
        return detectRemoteClipboardSupport(this.net);
    }

    /**
     * @param {string} text
     * @param {{ mode?: import('./store.js').SendMode, appendEnter?: boolean }} [opts]
     * @returns {Promise<SendResult>}
     */
    send(text, { mode = 'auto', appendEnter = false } = {}) {
        const content = String(text ?? '');
        if (content.length === 0) {
            return Promise.resolve({ ok: false, channel: null, reason: 'empty' });
        }
        if (!this.isStreaming()) {
            return Promise.resolve({ ok: false, channel: null, reason: 'not_streaming' });
        }

        const canClip = this.canUseClipboard();
        const nonAscii = hasNonAscii(content);
        const multiLine = /\r?\n/.test(content);

        /** @type {'text' | 'clipboard'} */
        let targetChannel = 'text';
        let nonAsciiWarn = false;

        if (mode === 'clipboard') {
            if (!canClip) {
                return Promise.resolve({ ok: false, channel: null, reason: 'clipboard_unsupported' });
            }
            targetChannel = 'clipboard';
        } else if (mode === 'text') {
            targetChannel = 'text';
            nonAsciiWarn = nonAscii;
        } else {
            // auto 模式路由策略
            if (!multiLine && isSingleLineAscii(content)) {
                targetChannel = 'text';
            } else if (canClip) {
                targetChannel = 'clipboard';
            } else if (nonAscii) {
                return Promise.resolve({ ok: false, channel: null, reason: 'clipboard_unsupported' });
            } else {
                // 多行纯 ASCII 且远端无剪贴板 -> 拆分逐行 sendText + Enter
                targetChannel = 'text';
            }
        }

        const task = this.queue.then(() =>
            this.#executeSend(content, targetChannel, Boolean(appendEnter), nonAsciiWarn)
        );
        this.queue = task.then(() => { }, () => { });
        return task;
    }

    /**
     * 请求远端读取剪贴板
     * @returns {boolean}
     */
    pullClipboard() {
        if (!this.isStreaming() || !this.canUseClipboard()) return false;
        this.net.getClipboard(0);
        return true;
    }

    destroy() {
        for (const timer of this.timers) {
            clearTimeout(timer);
        }
        this.timers.clear();
        this.#releaseEnter();
    }

    /**
     * @param {string} content
     * @param {'text' | 'clipboard'} channel
     * @param {boolean} appendEnter
     * @param {boolean} nonAsciiWarn
     * @returns {Promise<SendResult>}
     */
    async #executeSend(content, channel, appendEnter, nonAsciiWarn) {
        if (this.signal?.aborted) {
            return { ok: false, channel: null, reason: 'aborted' };
        }
        if (!this.isStreaming()) {
            return { ok: false, channel: null, reason: 'not_streaming' };
        }

        try {
            if (channel === 'clipboard') {
                this.net.setClipboard(content, true);
                if (appendEnter) {
                    const okWait = await this.#sleep(this.options.pasteEnterDelayMs);
                    if (!okWait) return { ok: false, channel, reason: 'aborted' };
                    await this.#tapEnter();
                }
            } else {
                const lines = content.split(/\r?\n/);
                for (let i = 0; i < lines.length; i++) {
                    if (this.signal?.aborted || !this.isStreaming()) {
                        return { ok: false, channel, reason: 'aborted' };
                    }
                    const chunks = chunkLine(lines[i], this.options.chunkSize);
                    for (let c = 0; c < chunks.length; c++) {
                        if (this.signal?.aborted || !this.isStreaming()) {
                            return { ok: false, channel, reason: 'aborted' };
                        }
                        this.net.sendText(chunks[c]);
                        if (this.options.chunkDelayMs > 0 && (c < chunks.length - 1 || i < lines.length - 1)) {
                            const okWait = await this.#sleep(this.options.chunkDelayMs);
                            if (!okWait) return { ok: false, channel, reason: 'aborted' };
                        }
                    }
                    if (i < lines.length - 1 || appendEnter) {
                        const okTap = await this.#tapEnter();
                        if (!okTap) return { ok: false, channel, reason: 'aborted' };
                    }
                }
            }
            return { ok: true, channel, nonAsciiWarn };
        } catch (err) {
            this.#releaseEnter();
            return {
                ok: false,
                channel,
                reason: 'error',
                error: err?.message || String(err),
            };
        }
    }

    async #tapEnter() {
        if (this.signal?.aborted || !this.isStreaming()) return false;
        this.net.sendKeyboard(INPUT_ACTION.DOWN, KEYCODE_ENTER, 0, 0);
        this.enterPressed = true;
        const okWait = await this.#sleep(25);
        this.#releaseEnter();
        if (!okWait) return false;
        if (this.options.chunkDelayMs > 0) {
            await this.#sleep(Math.min(this.options.chunkDelayMs, 30));
        }
        return true;
    }

    #releaseEnter() {
        if (!this.enterPressed) return;
        this.enterPressed = false;
        try {
            this.net.sendKeyboard(INPUT_ACTION.UP, KEYCODE_ENTER, 0, 0);
        } catch {
            // ignore
        }
    }

    /**
     * @param {number} ms
     * @returns {Promise<boolean>}
     */
    #sleep(ms) {
        if (ms <= 0) return Promise.resolve(!this.signal?.aborted);
        return new Promise((resolve) => {
            if (this.signal?.aborted) {
                resolve(false);
                return;
            }
            const timer = window.setTimeout(() => {
                this.timers.delete(timer);
                resolve(!this.signal?.aborted);
            }, ms);
            this.timers.add(timer);
        });
    }
}