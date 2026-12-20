// agent-js-runner/worker.js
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

function parseRgbColor(input) {
    if (!input) return null;
    if (typeof input === 'string') {
        const hex = input.trim().replace(/^#/, '');
        if (hex.length === 3) {
            const r = parseInt(hex[0] + hex[0], 16);
            const g = parseInt(hex[1] + hex[1], 16);
            const b = parseInt(hex[2] + hex[2], 16);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b };
        } else if (hex.length === 6) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b };
        }
        return null;
    }
    if (Array.isArray(input) && input.length >= 3) {
        return { r: Number(input[0]) || 0, g: Number(input[1]) || 0, b: Number(input[2]) || 0 };
    }
    if (typeof input === 'object' && 'r' in input && 'g' in input && 'b' in input) {
        return { r: Number(input.r) || 0, g: Number(input.g) || 0, b: Number(input.b) || 0 };
    }
    return null;
}

function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;

    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
        else if (max === gn) h = ((bn - rn) / d + 2) / 6;
        else h = ((rn - gn) / d + 4) / 6;
    }

    return {
        h: Math.round(h * 360),
        s: Math.round(s * 100),
        l: Math.round(l * 100),
    };
}

function createScreenHelper(screenPayload) {
    if (!screenPayload || !screenPayload.buffer) return null;
    const rawWidth = screenPayload.width;
    const rawHeight = screenPayload.height;
    const data = new Uint8ClampedArray(screenPayload.buffer);

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
    const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
    const formatHex = (r, g, b) => '#' + toHex(r) + toHex(g) + toHex(b);

    const toRaw = (nx, ny) => {
        const cx = clamp(Number(nx) || 0, 0, 1000);
        const cy = clamp(Number(ny) || 0, 0, 1000);
        return {
            px: clamp(Math.round((cx / 1000) * (rawWidth - 1)), 0, rawWidth - 1),
            py: clamp(Math.round((cy / 1000) * (rawHeight - 1)), 0, rawHeight - 1),
        };
    };

    const toNormX = (px) => (rawWidth > 1 ? Number(((clamp(px, 0, rawWidth - 1) / (rawWidth - 1)) * 1000).toFixed(1)) : 0);
    const toNormY = (py) => (rawHeight > 1 ? Number(((clamp(py, 0, rawHeight - 1) / (rawHeight - 1)) * 1000).toFixed(1)) : 0);
    // const toNorm = (px, py) => ({ x: toNormX(Number(px) || 0), y: toNormY(Number(py) || 0) });

    const resolveRawRegion = (region) => {
        const nx1 = clamp(Number(region?.x1 ?? 0), 0, 1000);
        const ny1 = clamp(Number(region?.y1 ?? 0), 0, 1000);
        const nx2 = clamp(Number(region?.x2 ?? 1000), 0, 1000);
        const ny2 = clamp(Number(region?.y2 ?? 1000), 0, 1000);
        const px1 = clamp(Math.floor((Math.min(nx1, nx2) / 1000) * rawWidth), 0, rawWidth - 1);
        const py1 = clamp(Math.floor((Math.min(ny1, ny2) / 1000) * rawHeight), 0, rawHeight - 1);
        const px2 = clamp(Math.ceil((Math.max(nx1, nx2) / 1000) * rawWidth), px1 + 1, rawWidth);
        const py2 = clamp(Math.ceil((Math.max(ny1, ny2) / 1000) * rawHeight), py1 + 1, rawHeight);
        return { px1, py1, px2, py2 };
    };

    const makeMatcher = (color, tolerance, predicate) => {
        if (typeof predicate === 'function') {
            return (r, g, b, px, py) => Boolean(predicate(r, g, b, toNormX(px), toNormY(py)));
        }
        const target = parseRgbColor(color);
        if (!target) {
            throw new TypeError('Provide either a valid "color" ("#rrggbb" / {r,g,b}) or a "predicate(r,g,b,x,y)" function.');
        }
        const tolSq = Math.pow(Math.max(0, Number(tolerance ?? 45)), 2);
        const tr = target.r;
        const tg = target.g;
        const tb = target.b;
        return (r, g, b) => {
            const dr = r - tr;
            const dg = g - tg;
            const db = b - tb;
            return dr * dr + dg * dg + db * db <= tolSq;
        };
    };

    return Object.freeze({
        // rawWidth,
        // rawHeight,
        // data,
        // toRaw,
        // toNorm,
        rgbToHsl,

        /** 输入输出统一为 0-1000 归一化坐标，返回 { x, y, r, g, b, a, hex } */
        getPixel(nx, ny) {
            const x = clamp(Number(nx) || 0, 0, 1000);
            const y = clamp(Number(ny) || 0, 0, 1000);
            const { px, py } = toRaw(x, y);
            const idx = (py * rawWidth + px) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];
            return { x, y, r, g, b, a, hex: formatHex(r, g, b) };
        },

        /** 按 0-1000 归一化区域计算平均 RGB 颜色 */
        getRegionAvgColor(x1, y1, x2, y2) {
            const { px1, py1, px2, py2 } = resolveRawRegion({ x1, y1, x2, y2 });
            let r = 0, g = 0, b = 0, count = 0;
            for (let y = py1; y < py2; y++) {
                for (let x = px1; x < px2; x++) {
                    const idx = (y * rawWidth + x) * 4;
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
            return { r, g, b, hex: formatHex(r, g, b), count };
        },

        /**
         * 空间颜色聚类：查找匹配颜色或自定义判定函数的连通目标块，坐标全部为 0-1000 归一化
         * @param {{
         *   color?: string | { r: number, g: number, b: number } | number[],
         *   tolerance?: number,
         *   predicate?: (r: number, g: number, b: number, x: number, y: number) => boolean,
         *   region?: { x1: number, y1: number, x2: number, y2: number },
         *   step?: number,
         *   mergeRadius?: number,
         *   minCount?: number,
         *   maxBlobs?: number,
         * }} options
         */
        findColorBlobs(options = {}) {
            const {
                color,
                tolerance = 45,
                predicate,
                region,
                step: rawStep = 2,
                mergeRadius = 15,
                minCount = 3,
                maxBlobs = 30,
            } = options || {};

            const match = makeMatcher(color, tolerance, predicate);
            const step = clamp(Math.round(Number(rawStep) || 2), 1, 16);
            const { px1, py1, px2, py2 } = resolveRawRegion(region);

            const gw = Math.ceil((px2 - px1) / step);
            const gh = Math.ceil((py2 - py1) / step);
            const mask = new Uint8Array(gw * gh);

            for (let gy = 0; gy < gh; gy++) {
                const py = py1 + gy * step;
                const rowBase = py * rawWidth;
                const gRowBase = gy * gw;
                for (let gx = 0; gx < gw; gx++) {
                    const px = px1 + gx * step;
                    const idx = (rowBase + px) * 4;
                    if (match(data[idx], data[idx + 1], data[idx + 2], px, py)) {
                        mask[gRowBase + gx] = 1;
                    }
                }
            }

            // 8 邻域 BFS 连通域聚类
            const visited = new Uint8Array(gw * gh);
            const queue = new Int32Array(gw * gh);
            const rawClusters = [];

            for (let start = 0; start < mask.length; start++) {
                if (!mask[start] || visited[start]) continue;
                visited[start] = 1;
                let head = 0;
                let tail = 0;
                queue[tail++] = start;

                let count = 0;
                let sumPx = 0, sumPy = 0;
                let sumR = 0, sumG = 0, sumB = 0;
                let minPx = rawWidth, minPy = rawHeight;
                let maxPx = 0, maxPy = 0;

                while (head < tail) {
                    const cur = queue[head++];
                    const gy = (cur / gw) | 0;
                    const gx = cur - gy * gw;
                    const px = px1 + gx * step;
                    const py = py1 + gy * step;
                    const pIdx = (py * rawWidth + px) * 4;

                    count++;
                    sumPx += px;
                    sumPy += py;
                    sumR += data[pIdx];
                    sumG += data[pIdx + 1];
                    sumB += data[pIdx + 2];
                    if (px < minPx) minPx = px;
                    if (px > maxPx) maxPx = px;
                    if (py < minPy) minPy = py;
                    if (py > maxPy) maxPy = py;

                    const y0 = gy > 0 ? gy - 1 : 0;
                    const y1 = gy + 1 < gh ? gy + 1 : gh - 1;
                    const x0 = gx > 0 ? gx - 1 : 0;
                    const x1 = gx + 1 < gw ? gx + 1 : gw - 1;

                    for (let ny = y0; ny <= y1; ny++) {
                        const nRow = ny * gw;
                        for (let nx = x0; nx <= x1; nx++) {
                            const nIdx = nRow + nx;
                            if (mask[nIdx] && !visited[nIdx]) {
                                visited[nIdx] = 1;
                                queue[tail++] = nIdx;
                            }
                        }
                    }
                }

                rawClusters.push({
                    count,
                    sumPx,
                    sumPy,
                    sumR,
                    sumG,
                    sumB,
                    minPx,
                    minPy,
                    maxPx,
                    maxPy,
                    nx1: toNormX(minPx),
                    ny1: toNormY(minPy),
                    nx2: toNormX(maxPx),
                    ny2: toNormY(maxPy),
                });
            }

            // 可选近邻合并（按归一化包围盒最小间距 <= mergeRadius，使用并查集）
            let merged = rawClusters;
            const radius = Math.max(0, Number(mergeRadius) || 0);
            if (radius > 0 && rawClusters.length > 1) {
                let pool = rawClusters;
                if (pool.length > 800) {
                    pool = pool.slice().sort((a, b) => b.count - a.count).slice(0, 800);
                }
                const n = pool.length;
                const parent = new Int32Array(n);
                for (let i = 0; i < n; i++) parent[i] = i;
                const find = (x) => {
                    while (parent[x] !== x) {
                        parent[x] = parent[parent[x]];
                        x = parent[x];
                    }
                    return x;
                };

                const radiusSq = radius * radius;
                for (let i = 0; i < n; i++) {
                    const a = pool[i];
                    for (let j = i + 1; j < n; j++) {
                        const b = pool[j];
                        const dx = Math.max(0, a.nx1 - b.nx2, b.nx1 - a.nx2);
                        if (dx > radius) continue;
                        const dy = Math.max(0, a.ny1 - b.ny2, b.ny1 - a.ny2);
                        if (dx * dx + dy * dy <= radiusSq) {
                            const ri = find(i);
                            const rj = find(j);
                            if (ri !== rj) parent[rj] = ri;
                        }
                    }
                }

                const groups = new Map();
                for (let i = 0; i < n; i++) {
                    const root = find(i);
                    const c = pool[i];
                    let g = groups.get(root);
                    if (!g) {
                        g = { ...c };
                        groups.set(root, g);
                    } else {
                        g.count += c.count;
                        g.sumPx += c.sumPx;
                        g.sumPy += c.sumPy;
                        g.sumR += c.sumR;
                        g.sumG += c.sumG;
                        g.sumB += c.sumB;
                        if (c.minPx < g.minPx) g.minPx = c.minPx;
                        if (c.maxPx > g.maxPx) g.maxPx = c.maxPx;
                        if (c.minPy < g.minPy) g.minPy = c.minPy;
                        if (c.maxPy > g.maxPy) g.maxPy = c.maxPy;
                    }
                }
                merged = Array.from(groups.values());
            }

            const minC = Math.max(1, Math.round(Number(minCount) || 1));
            const limit = clamp(Math.round(Number(maxBlobs) || 30), 1, 200);

            return merged
                .filter((c) => c.count >= minC)
                .sort((a, b) => b.count - a.count)
                .slice(0, limit)
                .map((c) => {
                    const r = Math.round(c.sumR / c.count);
                    const g = Math.round(c.sumG / c.count);
                    const b = Math.round(c.sumB / c.count);
                    return {
                        x: toNormX(c.sumPx / c.count),
                        y: toNormY(c.sumPy / c.count),
                        box: {
                            x1: toNormX(c.minPx),
                            y1: toNormY(c.minPy),
                            x2: toNormX(c.maxPx),
                            y2: toNormY(c.maxPy),
                        },
                        count: c.count,
                        avgColor: { r, g, b, hex: formatHex(r, g, b) },
                    };
                });
        },

        /**
         * 色彩空间聚类（5-bit 直方图量化 + 确定性加权 K-Means），提取区域主要颜色与占比
         * @param {{
         *   region?: { x1: number, y1: number, x2: number, y2: number },
         *   k?: number,
         *   step?: number,
         *   maxIter?: number,
         * }} [options]
         */
        clusterColors(options = {}) {
            const {
                region,
                k: rawK = 5,
                step: rawStep = 4,
                maxIter: rawIter = 12,
            } = options || {};

            const k = clamp(Math.round(Number(rawK) || 5), 1, 16);
            const step = clamp(Math.round(Number(rawStep) || 4), 1, 32);
            const maxIter = clamp(Math.round(Number(rawIter) || 12), 1, 30);
            const { px1, py1, px2, py2 } = resolveRawRegion(region);

            const buckets = new Map();
            let totalSamples = 0;

            for (let y = py1; y < py2; y += step) {
                const rowBase = y * rawWidth;
                for (let x = px1; x < px2; x += step) {
                    const idx = (rowBase + x) * 4;
                    const r = data[idx];
                    const g = data[idx + 1];
                    const b = data[idx + 2];
                    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
                    let entry = buckets.get(key);
                    if (!entry) {
                        entry = { count: 1, sumR: r, sumG: g, sumB: b };
                        buckets.set(key, entry);
                    } else {
                        entry.count++;
                        entry.sumR += r;
                        entry.sumG += g;
                        entry.sumB += b;
                    }
                    totalSamples++;
                }
            }

            if (totalSamples === 0) return [];

            const points = Array.from(buckets.values()).map((e) => ({
                r: e.sumR / e.count,
                g: e.sumG / e.count,
                b: e.sumB / e.count,
                count: e.count,
            }));

            const numClusters = Math.min(k, points.length);

            // 确定性种子初始化：第 1 个选主色，后续选 (最小色距² × sqrt(权重)) 最大者，兼顾显著小目标与大背景
            const centroids = [];
            let first = points[0];
            for (let i = 1; i < points.length; i++) {
                if (points[i].count > first.count) first = points[i];
            }
            centroids.push({ r: first.r, g: first.g, b: first.b });

            while (centroids.length < numClusters) {
                let bestPoint = points[0];
                let bestScore = -1;
                for (let i = 0; i < points.length; i++) {
                    const p = points[i];
                    let minDistSq = Infinity;
                    for (let c = 0; c < centroids.length; c++) {
                        const dr = p.r - centroids[c].r;
                        const dg = p.g - centroids[c].g;
                        const db = p.b - centroids[c].b;
                        const d2 = dr * dr + dg * dg + db * db;
                        if (d2 < minDistSq) minDistSq = d2;
                    }
                    const score = minDistSq * Math.sqrt(p.count);
                    if (score > bestScore) {
                        bestScore = score;
                        bestPoint = p;
                    }
                }
                centroids.push({ r: bestPoint.r, g: bestPoint.g, b: bestPoint.b });
            }

            const assign = new Int32Array(points.length);
            const sumR = new Float64Array(numClusters);
            const sumG = new Float64Array(numClusters);
            const sumB = new Float64Array(numClusters);
            const counts = new Float64Array(numClusters);

            for (let iter = 0; iter < maxIter; iter++) {
                sumR.fill(0);
                sumG.fill(0);
                sumB.fill(0);
                counts.fill(0);
                let changed = false;

                for (let i = 0; i < points.length; i++) {
                    const p = points[i];
                    let bestC = 0;
                    let bestDist = Infinity;
                    for (let c = 0; c < numClusters; c++) {
                        const dr = p.r - centroids[c].r;
                        const dg = p.g - centroids[c].g;
                        const db = p.b - centroids[c].b;
                        const d2 = dr * dr + dg * dg + db * db;
                        if (d2 < bestDist) {
                            bestDist = d2;
                            bestC = c;
                        }
                    }
                    if (assign[i] !== bestC) {
                        assign[i] = bestC;
                        changed = true;
                    }
                    sumR[bestC] += p.r * p.count;
                    sumG[bestC] += p.g * p.count;
                    sumB[bestC] += p.b * p.count;
                    counts[bestC] += p.count;
                }

                for (let c = 0; c < numClusters; c++) {
                    if (counts[c] > 0) {
                        centroids[c].r = sumR[c] / counts[c];
                        centroids[c].g = sumG[c] / counts[c];
                        centroids[c].b = sumB[c] / counts[c];
                    }
                }
                if (!changed) break;
            }

            const results = [];
            for (let c = 0; c < numClusters; c++) {
                if (counts[c] <= 0) continue;
                const r = Math.round(centroids[c].r);
                const g = Math.round(centroids[c].g);
                const b = Math.round(centroids[c].b);
                results.push({
                    r,
                    g,
                    b,
                    hex: formatHex(r, g, b),
                    ratio: Number((counts[c] / totalSamples).toFixed(4)),
                    count: Math.round(counts[c]),
                });
            }

            return results.sort((a, b) => b.count - a.count);
        },

        /**
         * 将 0-1000 区域渲染为紧凑 ASCII 图（提供 color/predicate 时输出 #/.，否则输出亮度阶梯）
         * @param {{
         *   region?: { x1: number, y1: number, x2: number, y2: number },
         *   cols?: number,
         *   rows?: number,
         *   color?: string | { r: number, g: number, b: number } | number[],
         *   tolerance?: number,
         *   predicate?: (r: number, g: number, b: number, x: number, y: number) => boolean,
         * }} [options]
         */
        renderAscii(options = {}) {
            const {
                region,
                cols: rawCols = 48,
                rows: rawRows = 24,
                color,
                tolerance = 45,
                predicate,
            } = options || {};

            const cols = clamp(Math.round(Number(rawCols) || 48), 4, 120);
            const rows = clamp(Math.round(Number(rawRows) || 24), 4, 80);
            const { px1, py1, px2, py2 } = resolveRawRegion(region);
            const w = px2 - px1;
            const h = py2 - py1;

            const hasBinary = Boolean(color || typeof predicate === 'function');
            const match = hasBinary ? makeMatcher(color, tolerance, predicate) : null;
            const ramp = ' .:-=+*#%@';
            const lines = [];

            for (let rIdx = 0; rIdx < rows; rIdx++) {
                const py = clamp(Math.floor(py1 + ((rIdx + 0.5) / rows) * h), 0, rawHeight - 1);
                const rowBase = py * rawWidth;
                let line = '';
                for (let cIdx = 0; cIdx < cols; cIdx++) {
                    const px = clamp(Math.floor(px1 + ((cIdx + 0.5) / cols) * w), 0, rawWidth - 1);
                    const idx = (rowBase + px) * 4;
                    const r = data[idx];
                    const g = data[idx + 1];
                    const b = data[idx + 2];
                    if (match) {
                        line += match(r, g, b, px, py) ? '#' : '.';
                    } else {
                        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                        line += ramp[Math.min(ramp.length - 1, Math.floor(lum * ramp.length))];
                    }
                }
                lines.push(line);
            }
            return lines.join('\n');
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