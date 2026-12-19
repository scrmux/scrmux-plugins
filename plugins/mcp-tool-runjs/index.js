// agent-js-runner/index.js
import { definePlugin, PERMISSIONS, registerAgentTool } from '@scrmux/sdk';

const MAX_SCREEN_DIM = 1280;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 30000;

const JS_ICON_PATH =
    'M3 3h18v18H3V3zm4.73 15.04c.4.85 1.19 1.55 2.54 1.55 1.5 0 2.53-.8 2.53-2.55v-5.78h-1.7V17c0 .86-.35 1.08-.9 1.08-.58 0-.82-.4-1.09-.87l-1.38.83zm5.98-.18c.5.98 1.51 1.73 3.09 1.73 1.6 0 2.8-.83 2.8-2.36 0-1.41-.81-2.04-2.25-2.66l-.42-.18c-.73-.31-1.04-.52-1.04-1.02 0-.41.31-.73.81-.73.48 0 .8.21 1.09.73l1.31-.87c-.55-.96-1.33-1.33-2.4-1.33-1.51 0-2.48.96-2.48 2.23 0 1.38.81 2.03 2.03 2.55l.42.18c.78.34 1.24.55 1.24 1.13 0 .48-.45.83-1.15.83-.83 0-1.31-.43-1.67-1.03l-1.38.8z';

/**
 * Worker 引导脚本：在独立线程中执行自定义 async JS，捕获日志与返回值
 */
const WORKER_BOOTSTRAP_SOURCE = `
'use strict';

const hostPostMessage = self.postMessage.bind(self);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function safeFormat(value, maxLen) {
    if (value === undefined) return 'undefined';
    if (typeof value === 'string') {
        return value.length > maxLen ? value.slice(0, maxLen) + '... [truncated]' : value;
    }
    if (value instanceof Error) {
        return value.stack || (value.name + ': ' + value.message);
    }
    const seen = new WeakSet();
    try {
        const json = JSON.stringify(value, (key, val) => {
            if (typeof val === 'bigint') return val.toString() + 'n';
            if (ArrayBuffer.isView(val)) {
                return '[' + val.constructor.name + ' length=' + val.byteLength + ']';
            }
            if (val && typeof val === 'object') {
                if (seen.has(val)) return '[Circular]';
                seen.add(val);
            }
            return val;
        }, 2);
        if (json === undefined) return String(value);
        return json.length > maxLen ? json.slice(0, maxLen) + '... [truncated]' : json;
    } catch {
        const str = String(value);
        return str.length > maxLen ? str.slice(0, maxLen) + '... [truncated]' : str;
    }
}

function createScreenHelper(screenPayload) {
    if (!screenPayload || !screenPayload.buffer) return null;
    const width = screenPayload.width;
    const height = screenPayload.height;
    const data = new Uint8ClampedArray(screenPayload.buffer);

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
    const toHex = (n) => n.toString(16).padStart(2, '0');

    return Object.freeze({
        width,
        height,
        data,
        /** 按 0-1000 归一化坐标读取像素 RGBA 与十六进制颜色 */
        getPixel(nx, ny) {
            const x = clamp(Math.round((Number(nx) / 1000) * (width - 1)), 0, width - 1);
            const y = clamp(Math.round((Number(ny) / 1000) * (height - 1)), 0, height - 1);
            const idx = (y * width + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];
            return {
                x, y, r, g, b, a,
                hex: '#' + toHex(r) + toHex(g) + toHex(b),
            };
        },
        /** 按 0-1000 归一化区域计算平均 RGB 颜色 */
        getRegionAvgColor(x1, y1, x2, y2) {
            const px1 = clamp(Math.floor((Math.min(x1, x2) / 1000) * width), 0, width - 1);
            const py1 = clamp(Math.floor((Math.min(y1, y2) / 1000) * height), 0, height - 1);
            const px2 = clamp(Math.ceil((Math.max(x1, x2) / 1000) * width), px1 + 1, width);
            const py2 = clamp(Math.ceil((Math.max(y1, y2) / 1000) * height), py1 + 1, height);
            let r = 0, g = 0, b = 0, count = 0;
            for (let y = py1; y < py2; y++) {
                for (let x = px1; x < px2; x++) {
                    const idx = (y * width + x) * 4;
                    r += data[idx];
                    g += data[idx + 1];
                    b += data[idx + 2];
                    count++;
                }
            }
            if (count === 0) return { r: 0, g: 0, b: 0, hex: '#000000', count: 0 };
            r = Math.round(r / count);
            g = Math.round(g / count);
            b = Math.round(b / count);
            return { r, g, b, hex: '#' + toHex(r) + toHex(g) + toHex(b), count };
        },
    });
}

// 常规防误用：在 Worker 全局移除常见网络与存储接口
for (const key of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches']) {
    try {
        Object.defineProperty(self, key, { value: undefined, configurable: false, writable: false });
    } catch {
        // ignore
    }
}

self.onmessage = async (event) => {
    const { code, screenPayload, maxOutputChars = 8000 } = event.data || {};
    const logs = [];
    let totalLogChars = 0;
    let truncated = false;

    const pushLog = (level, args) => {
        if (truncated) return;
        const line = args.map((a) => safeFormat(a, 1000)).join(' ');
        const formatted = level === 'log' ? line : '[' + level + '] ' + line;
        totalLogChars += formatted.length + 1;
        if (totalLogChars > maxOutputChars) {
            truncated = true;
            logs.push('... [console output truncated]');
            return;
        }
        logs.push(formatted);
    };

    const customConsole = Object.freeze({
        log: (...args) => pushLog('log', args),
        info: (...args) => pushLog('info', args),
        warn: (...args) => pushLog('warn', args),
        error: (...args) => pushLog('error', args),
    });

    const screen = createScreenHelper(screenPayload);

    try {
        // 遮蔽 postMessage/self/globalThis，防止脚本干扰宿主通信通道
        const fn = new AsyncFunction(
            'console',
            'screen',
            'self',
            'globalThis',
            'postMessage',
            'close',
            code
        );
        const result = await fn(customConsole, screen, undefined, undefined, undefined, undefined);
        hostPostMessage({
            ok: true,
            logs,
            hasResult: result !== undefined,
            result: result !== undefined ? safeFormat(result, maxOutputChars) : '',
        });
    } catch (err) {
        hostPostMessage({
            ok: false,
            logs,
            error: safeFormat(err, maxOutputChars),
        });
    }
};
`;

/**
 * 从远端画布安全抓取缩略像素数据（兼容 transferControlToOffscreen 的画布）
 * @param {HTMLCanvasElement | null} sourceCanvas
 */
function captureScreenPixels(sourceCanvas) {
    if (!sourceCanvas || !sourceCanvas.width || !sourceCanvas.height) {
        return null;
    }
    const scale = Math.min(1, MAX_SCREEN_DIM / Math.max(sourceCanvas.width, sourceCanvas.height));
    const width = Math.max(1, Math.round(sourceCanvas.width * scale));
    const height = Math.max(1, Math.round(sourceCanvas.height * scale));

    const tmp = document.createElement('canvas');
    tmp.width = width;
    tmp.height = height;
    const ctx2d = tmp.getContext('2d', { willReadFrequently: true });
    if (!ctx2d) return null;

    ctx2d.drawImage(sourceCanvas, 0, 0, width, height);
    const imageData = ctx2d.getImageData(0, 0, width, height);
    return {
        width,
        height,
        buffer: imageData.data.buffer,
    };
}

/**
 * 在隔离 Worker 中执行自定义 JS 代码
 * @param {{
 *   code: string,
 *   timeoutMs: number,
 *   maxOutputChars: number,
 *   screenPayload: { width: number, height: number, buffer: ArrayBuffer } | null,
 *   signal?: AbortSignal,
 * }} opts
 */
function runInWorker({ code, timeoutMs, maxOutputChars, screenPayload, signal }) {
    if (signal?.aborted) {
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return new Promise((resolve, reject) => {
        const blob = new Blob([WORKER_BOOTSTRAP_SOURCE], { type: 'application/javascript' });
        const workerUrl = URL.createObjectURL(blob);
        const worker = new Worker(workerUrl);

        let settled = false;
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
            URL.revokeObjectURL(workerUrl);
        };

        const finishResolve = (payload) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(payload);
        };

        const finishReject = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };

        const onAbort = () => {
            finishReject(new DOMException('Execution aborted by user', 'AbortError'));
        };

        const timer = setTimeout(() => {
            finishResolve({
                content: `Execution timed out after ${timeoutMs}ms (worker terminated).`,
                isError: true,
            });
        }, timeoutMs);

        signal?.addEventListener('abort', onAbort, { once: true });

        worker.onmessage = (event) => {
            const data = event.data || {};
            const parts = [];
            if (Array.isArray(data.logs) && data.logs.length > 0) {
                parts.push(`[Console]\n${data.logs.join('\n')}`);
            }
            if (data.ok) {
                if (data.hasResult) {
                    parts.push(`[Return]\n${data.result}`);
                }
                finishResolve({
                    content: parts.length > 0 ? parts.join('\n\n') : '(completed with no output)',
                    isError: false,
                });
            } else {
                parts.push(`[Error]\n${data.error || 'Unknown error'}`);
                finishResolve({
                    content: parts.join('\n\n'),
                    isError: true,
                });
            }
        };

        worker.onerror = (event) => {
            event.preventDefault();
            finishResolve({
                content: `[Worker Error]\n${event.message || 'Runtime failure'}`,
                isError: true,
            });
        };

        const transferList = screenPayload?.buffer ? [screenPayload.buffer] : [];
        worker.postMessage({ code, screenPayload, maxOutputChars }, transferList);
    });
}

export default definePlugin({
    id: 'scrmux.agent.js-runner',
    name: 'Agent Tool: JS Sandbox Runner',
    version: '1.0.0',
    sdkVersion: '1.1.1',
    category: 'agent_tool',
    description: 'Lets MCP Agent execute custom JavaScript in an isolated Web Worker with optional screen pixel access.',
    author: 'scrmux',
    scope: 'global',
    iconPath: JS_ICON_PATH,
    permissions: [PERMISSIONS.SCREEN],
    settings: [
        {
            key: 'default_timeout_ms',
            label: 'Default Timeout (ms)',
            description: 'Maximum execution time per JS run before terminating the worker.',
            type: 'number',
            default: 5000,
            min: MIN_TIMEOUT_MS,
            max: MAX_TIMEOUT_MS,
            step: 500,
        },
        {
            key: 'max_output_chars',
            label: 'Max Output Characters',
            description: 'Truncate console logs and return values beyond this length.',
            type: 'number',
            default: 8000,
            min: 500,
            max: 50000,
            step: 500,
        },
    ],

    setup(ctx) {
        registerAgentTool(
            ctx,
            {
                name: 'scrmux_run_js',
                description:
                    'Execute custom async JavaScript code in an isolated Web Worker (supports `await`, `return`, and `console.log`). Useful for calculations, puzzle/board solvers, JSON processing, or pixel color analysis. Set `with_screen: true` to inject `screen` ({ width, height, data, getPixel(nx, ny), getRegionAvgColor(x1, y1, x2, y2) } using 0-1000 normalized coordinates).',
                parameters: {
                    type: 'object',
                    properties: {
                        code: {
                            type: 'string',
                            description:
                                'JavaScript async function body to execute. Use `return ...` to return structured data and `console.log(...)` for debug output.',
                        },
                        with_screen: {
                            type: 'boolean',
                            description:
                                'Capture the current remote screen into a `screen` helper object inside the worker (default false).',
                        },
                        timeout_ms: {
                            type: 'number',
                            description:
                                'Optional timeout in milliseconds (100–30000). Defaults to plugin setting (5000ms).',
                        },
                    },
                    required: ['code'],
                },
            },
            async (args, { signal }) => {
                const code = typeof args?.code === 'string' ? args.code : '';
                if (!code.trim()) {
                    return { content: 'Error: "code" must be a non-empty string.', isError: true };
                }

                const defaultTimeout = Number(ctx.storage.get('default_timeout_ms', 5000)) || 5000;
                const maxOutputChars = Math.max(
                    500,
                    Number(ctx.storage.get('max_output_chars', 8000)) || 8000
                );
                const rawTimeout = args?.timeout_ms !== undefined ? Number(args.timeout_ms) : defaultTimeout;
                const timeoutMs = Math.min(
                    MAX_TIMEOUT_MS,
                    Math.max(MIN_TIMEOUT_MS, Number.isFinite(rawTimeout) ? rawTimeout : defaultTimeout)
                );

                let screenPayload = null;
                if (args?.with_screen) {
                    screenPayload = captureScreenPixels(ctx.screen.getRemoteCanvas());
                    if (!screenPayload) {
                        return {
                            content: 'Error: with_screen=true requested, but no active remote screen canvas is available.',
                            isError: true,
                        };
                    }
                }

                return runInWorker({
                    code,
                    timeoutMs,
                    maxOutputChars,
                    screenPayload,
                    signal,
                });
            }
        );
    },
});