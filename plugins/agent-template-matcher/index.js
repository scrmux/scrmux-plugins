// plugins/agent-template-matcher/index.js
import { definePlugin, registerAgentTool } from '@scrmux/sdk';

const WORKER_TIMEOUT_MS = 15000;

/**
 * Worker 核心计算脚本：预处理模板 + RGB 积分图 + O(1) 剪枝 + 粗精两级 ZNCC + NMS
 */
const MATCHER_WORKER_SOURCE = `
'use strict';

self.onmessage = (event) => {
    const {
        searchBuffer,
        tplBuffer,
        sw,
        sh,
        tw,
        th,
        searchBox,
        threshold,
        maxMatches,
    } = event.data;

    try {
        const searchData = new Uint8ClampedArray(searchBuffer);
        const tplData = new Uint8ClampedArray(tplBuffer);

        // 1. 预处理模板特征（均值与零均值向量模长）
        const nPix = tw * th;
        const nChannels = nPix * 3;
        const tplZeroMean = new Float32Array(nChannels);
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;

        for (let i = 0, p = 0; i < nPix; i++, p += 4) {
            sumR += tplData[p];
            sumG += tplData[p + 1];
            sumB += tplData[p + 2];
        }
        const meanR = sumR / nPix;
        const meanG = sumG / nPix;
        const meanB = sumB / nPix;

        let tplEnergy = 0;
        for (let i = 0, p = 0, c = 0; i < nPix; i++, p += 4, c += 3) {
            const dr = tplData[p] - meanR;
            const dg = tplData[p + 1] - meanG;
            const db = tplData[p + 2] - meanB;
            tplZeroMean[c] = dr;
            tplZeroMean[c + 1] = dg;
            tplZeroMean[c + 2] = db;
            tplEnergy += dr * dr + dg * dg + db * db;
        }

        // 拦截纯色无纹理模板，避免满屏误匹配
        if (tplEnergy / nChannels < 25) {
            self.postMessage({
                error: 'Selected template region is nearly solid-colored and lacks visual features to match reliably.',
            });
            return;
        }
        const tplNorm = Math.sqrt(tplEnergy);

        // 2. 构建搜索区 RGB 积分图，用于 O(1) 颜色均值剪枝
        const strideW = sw + 1;
        const intR = new Uint32Array(strideW * (sh + 1));
        const intG = new Uint32Array(strideW * (sh + 1));
        const intB = new Uint32Array(strideW * (sh + 1));

        for (let y = 0; y < sh; y++) {
            let rowR = 0;
            let rowG = 0;
            let rowB = 0;
            const rowOffset = y * sw * 4;
            const curRow = (y + 1) * strideW;
            const prevRow = y * strideW;
            for (let x = 0; x < sw; x++) {
                const p = rowOffset + x * 4;
                rowR += searchData[p];
                rowG += searchData[p + 1];
                rowB += searchData[p + 2];
                intR[curRow + x + 1] = intR[prevRow + x + 1] + rowR;
                intG[curRow + x + 1] = intG[prevRow + x + 1] + rowG;
                intB[curRow + x + 1] = intB[prevRow + x + 1] + rowB;
            }
        }

        const maxX = sw - tw;
        const maxY = sh - th;
        const meanTolSum = 48 * nPix; // 平均单通道色差容忍上限

        const evalZNCC = (wx, wy) => {
            const topRow = wy * strideW;
            const botRow = (wy + th) * strideW;
            const x1Idx = wx;
            const x2Idx = wx + tw;

            const wSumR = intR[botRow + x2Idx] - intR[botRow + x1Idx] - intR[topRow + x2Idx] + intR[topRow + x1Idx];
            const wSumG = intG[botRow + x2Idx] - intG[botRow + x1Idx] - intG[topRow + x2Idx] + intG[topRow + x1Idx];
            const wSumB = intB[botRow + x2Idx] - intB[botRow + x1Idx] - intB[topRow + x2Idx] + intB[topRow + x1Idx];

            // O(1) 均值差异剪枝
            const meanDiff =
                Math.abs(wSumR - sumR) +
                Math.abs(wSumG - sumG) +
                Math.abs(wSumB - sumB);
            if (meanDiff > meanTolSum) return -1;

            const wMeanR = wSumR / nPix;
            const wMeanG = wSumG / nPix;
            const wMeanB = wSumB / nPix;

            let dot = 0;
            let winEnergy = 0;
            let c = 0;

            for (let ty = 0; ty < th; ty++) {
                let p = ((wy + ty) * sw + wx) * 4;
                for (let tx = 0; tx < tw; tx++, p += 4, c += 3) {
                    const dr = searchData[p] - wMeanR;
                    const dg = searchData[p + 1] - wMeanG;
                    const db = searchData[p + 2] - wMeanB;
                    dot += dr * tplZeroMean[c] + dg * tplZeroMean[c + 1] + db * tplZeroMean[c + 2];
                    winEnergy += dr * dr + dg * dg + db * db;
                }
            }

            if (winEnergy <= 1e-5) return -1;
            return dot / (tplNorm * Math.sqrt(winEnergy));
        };

        // 3. 粗扫（小模板用 stride=1，常规用 stride=2）
        const coarseStep = Math.min(tw, th) >= 16 ? 2 : 1;
        const coarseThreshold = threshold - 0.08;
        const rawCandidates = [];

        for (let y = 0; y <= maxY; y += coarseStep) {
            for (let x = 0; x <= maxX; x += coarseStep) {
                const score = evalZNCC(x, y);
                if (score >= coarseThreshold) {
                    rawCandidates.push({ x, y, score });
                }
            }
        }

        // 4. 1 像素局部精修
        const refined = [];
        if (coarseStep === 1) {
            for (const cand of rawCandidates) {
                if (cand.score >= threshold) refined.push(cand);
            }
        } else {
            const visited = new Uint8Array((maxX + 1) * (maxY + 1));
            for (const cand of rawCandidates) {
                let bestX = cand.x;
                let bestY = cand.y;
                let bestScore = cand.score;
                const yStart = Math.max(0, cand.y - 1);
                const yEnd = Math.min(maxY, cand.y + 1);
                const xStart = Math.max(0, cand.x - 1);
                const xEnd = Math.min(maxX, cand.x + 1);

                for (let ny = yStart; ny <= yEnd; ny++) {
                    for (let nx = xStart; nx <= xEnd; nx++) {
                        const idx = ny * (maxX + 1) + nx;
                        if (visited[idx]) continue;
                        visited[idx] = 1;
                        const s = evalZNCC(nx, ny);
                        if (s > bestScore) {
                            bestScore = s;
                            bestX = nx;
                            bestY = ny;
                        }
                    }
                }
                if (bestScore >= threshold) {
                    refined.push({ x: bestX, y: bestY, score: bestScore });
                }
            }
        }

        refined.sort((a, b) => b.score - a.score);

        // 5. 非极大值抑制 (NMS) 去重并映射回全局 0-1000 坐标
        const minDistX = tw * 0.65;
        const minDistY = th * 0.65;
        const matches = [];
        const picked = [];

        const srSpanX = searchBox.x2 - searchBox.x1;
        const srSpanY = searchBox.y2 - searchBox.y1;

        for (const item of refined) {
            if (matches.length >= maxMatches) break;
            const overlapped = picked.some(
                (p) => Math.abs(p.x - item.x) < minDistX && Math.abs(p.y - item.y) < minDistY
            );
            if (overlapped) continue;
            picked.push({ x: item.x, y: item.y });

            const gx1 = Math.round(searchBox.x1 + (item.x / sw) * srSpanX);
            const gy1 = Math.round(searchBox.y1 + (item.y / sh) * srSpanY);
            const gx2 = Math.round(searchBox.x1 + ((item.x + tw) / sw) * srSpanX);
            const gy2 = Math.round(searchBox.y1 + ((item.y + th) / sh) * srSpanY);

            matches.push({
                index: matches.length + 1,
                x: Math.round((gx1 + gx2) / 2),
                y: Math.round((gy1 + gy2) / 2),
                box: { x1: gx1, y1: gy1, x2: gx2, y2: gy2 },
                score: Number(item.score.toFixed(3)),
            });
        }

        self.postMessage({ matches });
    } catch (err) {
        self.postMessage({ error: err && err.message ? err.message : String(err) });
    }
};
`;

/**
 * @typedef {{ x1: number, y1: number, x2: number, y2: number }} NormBox
 * @typedef {{ index: number, x: number, y: number, box: NormBox, score: number }} MatchItem
 */

/** @param {unknown} v */
function clampNorm(v) {
    return Math.max(0, Math.min(1000, Number(v) || 0));
}

/**
 * @param {{ x1?: unknown, y1?: unknown, x2?: unknown, y2?: unknown } | undefined} box
 * @returns {NormBox}
 */
function normalizeBox(box) {
    let x1 = clampNorm(box?.x1);
    let y1 = clampNorm(box?.y1);
    let x2 = clampNorm(box?.x2);
    let y2 = clampNorm(box?.y2);
    if (x1 > x2) [x1, x2] = [x2, x1];
    if (y1 > y2) [y1, y2] = [y2, y1];
    return { x1, y1, x2, y2 };
}

/**
 * 同步截取一帧用于后续标注（确保与发给 Worker 的像素属于同一视频帧）
 * @param {HTMLCanvasElement} canvas
 * @returns {HTMLCanvasElement | null}
 */
function capturePreviewFrame(canvas) {
    try {
        const previewScale = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
        const pw = Math.max(1, Math.round(canvas.width * previewScale));
        const ph = Math.max(1, Math.round(canvas.height * previewScale));
        const preview = document.createElement('canvas');
        preview.width = pw;
        preview.height = ph;
        const pg = preview.getContext('2d');
        if (!pg) return null;
        pg.drawImage(canvas, 0, 0, pw, ph);
        return preview;
    } catch {
        return null;
    }
}

/**
 * 在锁定的预览帧上绘制蓝色虚线模板框与绿色匹配编号框
 * @param {HTMLCanvasElement | null} preview
 * @param {NormBox} tplBox
 * @param {MatchItem[]} matches
 * @returns {string | null}
 */
function annotatePreviewFrame(preview, tplBox, matches) {
    if (!preview) return null;
    try {
        const pg = preview.getContext('2d');
        if (!pg) return null;

        const pw = preview.width;
        const ph = preview.height;
        pg.lineWidth = 2;
        pg.font = 'bold 12px monospace';

        // 蓝色虚线标出原始模板框
        pg.save();
        pg.strokeStyle = '#38bdf8';
        pg.setLineDash([4, 3]);
        pg.strokeRect(
            (tplBox.x1 / 1000) * pw,
            (tplBox.y1 / 1000) * ph,
            ((tplBox.x2 - tplBox.x1) / 1000) * pw,
            ((tplBox.y2 - tplBox.y1) / 1000) * ph
        );
        pg.restore();

        // 绿色实线标出所有匹配项及编号
        for (const m of matches) {
            const bx = (m.box.x1 / 1000) * pw;
            const by = (m.box.y1 / 1000) * ph;
            const bw = ((m.box.x2 - m.box.x1) / 1000) * pw;
            const bh = ((m.box.y2 - m.box.y1) / 1000) * ph;

            pg.strokeStyle = '#22c55e';
            pg.strokeRect(bx, by, bw, bh);

            const label = `#${m.index}`;
            const tagW = pg.measureText(label).width + 6;
            const tagY = by >= 16 ? by - 16 : by;
            pg.fillStyle = 'rgba(22, 163, 74, 0.9)';
            pg.fillRect(bx, tagY, tagW, 16);
            pg.fillStyle = '#ffffff';
            pg.fillText(label, bx + 3, tagY + 12);
        }
        return preview.toDataURL('image/jpeg', 0.82);
    } catch {
        return null;
    }
}

/**
 * 在独立 Worker 中执行模板匹配，支持 AbortSignal 立即终止
 * @param {string} workerUrl
 * @param {{
 *   searchBuffer: ArrayBuffer,
 *   tplBuffer: ArrayBuffer,
 *   sw: number,
 *   sh: number,
 *   tw: number,
 *   th: number,
 *   searchBox: NormBox,
 *   threshold: number,
 *   maxMatches: number,
 * }} payload
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<{ matches?: MatchItem[], error?: string }>}
 */
function runMatchInWorker(workerUrl, payload, signal) {
    if (signal?.aborted) {
        return Promise.reject(new DOMException('Template matching aborted by user.', 'AbortError'));
    }

    return new Promise((resolve, reject) => {
        const worker = new Worker(workerUrl);
        let settled = false;

        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
        };

        /** @param {{ matches?: MatchItem[], error?: string }} value */
        const finishResolve = (value) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
        };

        /** @param {Error} err */
        const finishReject = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };

        const onAbort = () => {
            finishReject(new DOMException('Template matching aborted by user.', 'AbortError'));
        };

        const timer = setTimeout(() => {
            finishResolve({ error: `Template matching timed out after ${WORKER_TIMEOUT_MS}ms.` });
        }, WORKER_TIMEOUT_MS);

        signal?.addEventListener('abort', onAbort, { once: true });

        worker.onmessage = (event) => {
            finishResolve(event.data || { error: 'Empty response from matcher worker.' });
        };

        worker.onerror = (event) => {
            event.preventDefault();
            finishResolve({ error: event.message || 'Matcher worker crashed.' });
        };

        worker.postMessage(payload, [payload.searchBuffer, payload.tplBuffer]);
    });
}

/**
 * 主线程抓帧 + Worker 异步匹配 + 回帧标注
 * @param {string} workerUrl
 * @param {HTMLCanvasElement | null} canvas
 * @param {{ x1?: unknown, y1?: unknown, x2?: unknown, y2?: unknown }} template
 * @param {{
 *   searchRegion?: { x1?: unknown, y1?: unknown, x2?: unknown, y2?: unknown },
 *   threshold?: number,
 *   maxMatches?: number,
 *   maxSearchDim?: number,
 *   signal?: AbortSignal,
 * }} [options]
 */
async function findSimilarTemplatesAsync(workerUrl, canvas, template, options = {}) {
    if (!canvas || !canvas.width || !canvas.height) {
        return { error: 'Remote screen canvas is not active.' };
    }

    const tplBox = normalizeBox(template);
    if (tplBox.x2 - tplBox.x1 < 4 || tplBox.y2 - tplBox.y1 < 4) {
        return { error: 'Template box is too small (minimum span is 4 in 0-1000 space).' };
    }

    const searchBox = options.searchRegion
        ? normalizeBox(options.searchRegion)
        : { x1: 0, y1: 0, x2: 1000, y2: 1000 };
    if (searchBox.x2 - searchBox.x1 < 10 || searchBox.y2 - searchBox.y1 < 10) {
        return { error: 'Search region is too small.' };
    }

    const threshold = Math.max(0.5, Math.min(0.99, Number(options.threshold) || 0.85));
    const maxMatches = Math.max(1, Math.min(50, Math.round(Number(options.maxMatches) || 20)));
    const maxSearchDim = Math.max(320, Math.min(1280, Math.round(Number(options.maxSearchDim) || 640)));

    // 1. 计算统一缩放比例，确保搜索区与模板保持严格 1:1 像素比例
    const srRawX = (searchBox.x1 / 1000) * canvas.width;
    const srRawY = (searchBox.y1 / 1000) * canvas.height;
    const srRawW = ((searchBox.x2 - searchBox.x1) / 1000) * canvas.width;
    const srRawH = ((searchBox.y2 - searchBox.y1) / 1000) * canvas.height;

    const scale = Math.min(1, maxSearchDim / Math.max(srRawW, srRawH));
    const sw = Math.max(1, Math.round(srRawW * scale));
    const sh = Math.max(1, Math.round(srRawH * scale));

    const tplRawX = (tplBox.x1 / 1000) * canvas.width;
    const tplRawY = (tplBox.y1 / 1000) * canvas.height;
    const tplRawW = ((tplBox.x2 - tplBox.x1) / 1000) * canvas.width;
    const tplRawH = ((tplBox.y2 - tplBox.y1) / 1000) * canvas.height;

    const tw = Math.max(4, Math.round(tplRawW * scale));
    const th = Math.max(4, Math.round(tplRawH * scale));

    if (tw >= sw || th >= sh) {
        return { error: 'Template must be smaller than the search region.' };
    }

    // 2. 同一帧内同步完成预览帧快照 + 搜索区/模板像素读取
    const previewCanvas = capturePreviewFrame(canvas);

    const workCanvas = document.createElement('canvas');
    workCanvas.width = sw;
    workCanvas.height = sh;
    const wg = workCanvas.getContext('2d', { willReadFrequently: true });
    if (!wg) return { error: 'Failed to create 2D context.' };
    wg.drawImage(canvas, srRawX, srRawY, srRawW, srRawH, 0, 0, sw, sh);
    const searchBuffer = wg.getImageData(0, 0, sw, sh).data.buffer;

    workCanvas.width = tw;
    workCanvas.height = th;
    wg.drawImage(canvas, tplRawX, tplRawY, tplRawW, tplRawH, 0, 0, tw, th);
    const tplBuffer = wg.getImageData(0, 0, tw, th).data.buffer;

    // 3. 移交 Worker 异步执行 ZNCC 匹配（不阻塞主线程）
    const workerRes = await runMatchInWorker(
        workerUrl,
        {
            searchBuffer,
            tplBuffer,
            sw,
            sh,
            tw,
            th,
            searchBox,
            threshold,
            maxMatches,
        },
        options.signal
    );

    if (workerRes.error || !workerRes.matches) {
        return { error: workerRes.error || 'Template matching failed.' };
    }

    // 4. 在锁定的同帧预览画布上绘制标注框
    const annotatedImage = annotatePreviewFrame(previewCanvas, tplBox, workerRes.matches);
    return { matches: workerRes.matches, annotatedImage };
}

export default definePlugin({
    id: 'scrmux.agent.template-matcher',

    setup(ctx) {
        /** @type {string | null} */
        let workerBlobUrl = null;
        const getWorkerUrl = () => {
            if (!workerBlobUrl) {
                const blob = new Blob([MATCHER_WORKER_SOURCE], { type: 'application/javascript' });
                workerBlobUrl = URL.createObjectURL(blob);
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
                name: 'scrmux_find_similar',
                description:
                    'Find all screen regions visually similar to a reference bounding box (x1, y1, x2, y2) in normalized 0-1000 coordinates. Returns matched center coordinates, boxes, similarity scores, and an annotated screenshot (blue dashed = template, green = matches).',
                parameters: {
                    type: 'object',
                    properties: {
                        x1: { type: 'number', description: 'Template left edge (0-1000).' },
                        y1: { type: 'number', description: 'Template top edge (0-1000).' },
                        x2: { type: 'number', description: 'Template right edge (0-1000).' },
                        y2: { type: 'number', description: 'Template bottom edge (0-1000).' },
                        search_region: {
                            type: 'object',
                            description: 'Optional sub-region in 0-1000 space to restrict search.',
                            properties: {
                                x1: { type: 'number' },
                                y1: { type: 'number' },
                                x2: { type: 'number' },
                                y2: { type: 'number' },
                            },
                            required: ['x1', 'y1', 'x2', 'y2'],
                        },
                        threshold: {
                            type: 'number',
                            description: 'Similarity threshold (0.50-0.99, default from plugin settings: 0.85).',
                        },
                        max_matches: {
                            type: 'number',
                            description: 'Maximum number of matches to return (1-50, default from plugin settings: 20).',
                        },
                    },
                    required: ['x1', 'y1', 'x2', 'y2'],
                },
            },
            async (args, { signal }) => {
                const defaultThreshold = Number(ctx.storage.get('default_threshold', 0.85)) || 0.85;
                const defaultMaxMatches = Number(ctx.storage.get('default_max_matches', 20)) || 20;
                const maxSearchDim = Number(ctx.storage.get('max_search_dim', 640)) || 640;

                const res = await findSimilarTemplatesAsync(
                    getWorkerUrl(),
                    ctx.screen.getRemoteCanvas(),
                    {
                        x1: args.x1,
                        y1: args.y1,
                        x2: args.x2,
                        y2: args.y2,
                    },
                    {
                        searchRegion: args.search_region,
                        threshold: args.threshold !== undefined ? Number(args.threshold) : defaultThreshold,
                        maxMatches: args.max_matches !== undefined ? Number(args.max_matches) : defaultMaxMatches,
                        maxSearchDim,
                        signal,
                    }
                );

                if (res.error || !res.matches) {
                    return {
                        content: `Error: ${res.error || 'Template matching failed.'}`,
                        isError: true,
                    };
                }

                return {
                    content: JSON.stringify({
                        count: res.matches.length,
                        matches: res.matches,
                    }),
                    image: res.annotatedImage || undefined,
                };
            }
        );
    },
});