// agent-js-runner/index.js
import { definePlugin, PERMISSIONS, registerAgentTool } from '@scrmux/sdk';
import WORKER_SOURCE from './worker.js?raw';

const MAX_SCREEN_DIM = 1280;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 30000;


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
 * @param {() => string} getWorkerUrl
 */
function runInWorker({ code, timeoutMs, maxOutputChars, screenPayload, signal }, getWorkerUrl) {
    if (signal?.aborted) {
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return new Promise((resolve, reject) => {
        const worker = new Worker(getWorkerUrl());

        let settled = false;
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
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

    setup(ctx) {
        /** @type {string | null} */
        let workerBlobUrl = null;
        const getWorkerUrl = () => {
            if (!workerBlobUrl) {
                workerBlobUrl = URL.createObjectURL(
                    new Blob([WORKER_SOURCE], { type: 'application/javascript' })
                );
            }
            return workerBlobUrl;
        };

        ctx.onCleanup(() => {
            if (workerBlobUrl) {
                URL.revokeObjectURL(workerBlobUrl);
                workerBlobUrl = null;
            }
        });

        registerAgentTool(
            ctx,
            {
                name: 'scrmux_run_js',
                description:
                    'Execute custom async JavaScript in an isolated Web Worker (`await`, `return`, `console.log`). ' +
                    'Set `with_screen: true` to inject the `screen` object (when `with_screen` is false, `screen` is `null`; ALL coordinates below are normalized 0-1000, directly usable in click/drag/mouse/finger/curve tools): ' +
                    '`screen.getPixel(x, y)` -> `{x,y,r,g,b,a,hex}`; ' +
                    '`screen.getRegionAvgColor(x1,y1,x2,y2)` -> `{r,g,b,hex,count}`; ' +
                    '`screen.findColorBlobs({color?, tolerance?, predicate?(r,g,b,x,y), region?, step?, mergeRadius?, minCount?, maxBlobs?})` -> `[{x,y,box:{x1,y1,x2,y2},count,avgColor:{r,g,b,hex}}]`; ' +
                    '`screen.clusterColors({region?, k?, step?})` -> `[{r,g,b,hex,ratio,count}]`; ' +
                    '`screen.renderAscii({region?, cols?, rows?, color?, tolerance?, predicate?})` -> ASCII string; ' +
                    '`screen.rgbToHsl(r,g,b)` -> `{h,s,l}`. ' +
                    'Raw buffer: `screen.data`, `screen.rawWidth`, `screen.rawHeight`, `screen.toRaw(x,y)`, `screen.toNorm(px,py)`.',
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
                }, getWorkerUrl);
            }
        );
    },
});