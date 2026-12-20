// plugins/capture-studio/core/frame-source.js

/**
 * 解析 getComputedStyle(el).objectPosition 的单个轴向值（% 或 px）
 * @param {string | undefined} token
 * @param {number} freeSpace
 * @returns {number}
 */
function resolveObjectPositionAxis(token, freeSpace) {
    if (!token) return freeSpace * 0.5;
    if (token.endsWith('%')) {
        const pct = parseFloat(token);
        return Number.isFinite(pct) ? freeSpace * (pct / 100) : freeSpace * 0.5;
    }
    const px = parseFloat(token);
    return Number.isFinite(px) ? px : freeSpace * 0.5;
}

/**
 * 计算 <canvas> 位图内容在视口中的真实绘制矩形（修正 object-fit / object-position / border / padding）
 * @param {HTMLCanvasElement} canvas
 * @returns {{
 *   rect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
 *   visibleRect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
 * }}
 */
export function getRenderedCanvasRect(canvas) {
    const raw = canvas.getBoundingClientRect();
    const style = getComputedStyle(canvas);

    const bL = parseFloat(style.borderLeftWidth) || 0;
    const bR = parseFloat(style.borderRightWidth) || 0;
    const bT = parseFloat(style.borderTopWidth) || 0;
    const bB = parseFloat(style.borderBottomWidth) || 0;
    const pL = parseFloat(style.paddingLeft) || 0;
    const pR = parseFloat(style.paddingRight) || 0;
    const pT = parseFloat(style.paddingTop) || 0;
    const pB = parseFloat(style.paddingBottom) || 0;

    const boxLeft = raw.left + bL + pL;
    const boxTop = raw.top + bT + pT;
    const boxW = Math.max(0, raw.width - bL - bR - pL - pR);
    const boxH = Math.max(0, raw.height - bT - bB - pT - pB);

    const srcW = canvas.width;
    const srcH = canvas.height;
    if (boxW <= 0 || boxH <= 0 || srcW <= 0 || srcH <= 0) {
        const fallback = {
            left: boxLeft,
            top: boxTop,
            right: boxLeft + boxW,
            bottom: boxTop + boxH,
            width: boxW,
            height: boxH,
        };
        return { rect: fallback, visibleRect: fallback };
    }

    const fit = style.objectFit || 'fill';
    let drawW = boxW;
    let drawH = boxH;

    if (fit === 'contain') {
        const scale = Math.min(boxW / srcW, boxH / srcH);
        drawW = srcW * scale;
        drawH = srcH * scale;
    } else if (fit === 'cover') {
        const scale = Math.max(boxW / srcW, boxH / srcH);
        drawW = srcW * scale;
        drawH = srcH * scale;
    } else if (fit === 'none') {
        drawW = srcW;
        drawH = srcH;
    } else if (fit === 'scale-down') {
        const scale = Math.min(1, boxW / srcW, boxH / srcH);
        drawW = srcW * scale;
        drawH = srcH * scale;
    }

    const [posXToken = '50%', posYToken = '50%'] = (style.objectPosition || '50% 50%').trim().split(/\s+/);
    const left = boxLeft + resolveObjectPositionAxis(posXToken, boxW - drawW);
    const top = boxTop + resolveObjectPositionAxis(posYToken, boxH - drawH);
    const right = left + drawW;
    const bottom = top + drawH;

    // 可见裁剪边界（contain 模式下与 rect 相同；cover 模式下钳制在容器可见区域内）
    const visLeft = Math.max(boxLeft, left);
    const visTop = Math.max(boxTop, top);
    const visRight = Math.min(boxLeft + boxW, right);
    const visBottom = Math.min(boxTop + boxH, bottom);

    return {
        rect: { left, top, right, bottom, width: drawW, height: drawH },
        visibleRect: {
            left: visLeft,
            top: visTop,
            right: visRight,
            bottom: visBottom,
            width: Math.max(0, visRight - visLeft),
            height: Math.max(0, visBottom - visTop),
        },
    };
}

/**
 * 将尺寸向下对齐到 2 的倍数（H.264 / YUV420 编码硬性要求）
 * @param {number} n
 * @returns {number}
 */
export function toEvenDimension(n) {
    const v = Math.floor(Number(n) || 0);
    return Math.max(2, v - (v % 2));
}

/**
 * 判断画布当前是否处于有效可见渲染状态
 * @param {HTMLCanvasElement | null | undefined} canvas
 * @returns {canvas is HTMLCanvasElement}
 */
function isCanvasActive(canvas) {
    if (!(canvas instanceof HTMLCanvasElement)) return false;
    if (!canvas.isConnected || canvas.width <= 0 || canvas.height <= 0) return false;
    if (Boolean(canvas.hidden)) return false;

    const style = getComputedStyle(canvas);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
    }

    const rect = canvas.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

/**
 * 等待下一帧动画回调（页面不可见时降级为微任务，避免挂起）
 * @returns {Promise<void>}
 */
function nextAnimationFrame() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return Promise.resolve();
    }
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * 统一画面采集源：封装 remoteCanvas / srCanvas 路由、选区坐标映射与 VideoFrame 创建
 */
export class FrameSource {
    /**
     * @param {{
     *   getRemoteCanvas: () => HTMLCanvasElement | null,
     *   getSrCanvas: () => HTMLCanvasElement | null,
     * }} screenApi
     */
    constructor(screenApi) {
        this.screenApi = screenApi;
        /** @type {HTMLCanvasElement | null} */
        this.stagingCanvas = null;
        /** @type {CanvasRenderingContext2D | null} */
        this.stagingCtx = null;
    }

    /**
     * 解析当前生效的目标画布
     * @param {'auto' | 'raw' | 'sr'} [sourceMode]
     * @returns {{ canvas: HTMLCanvasElement, width: number, height: number, kind: 'sr' | 'raw' } | null}
     */
    resolve(sourceMode = 'auto') {
        const srCanvas = this.screenApi.getSrCanvas?.() ?? null;
        const rawCanvas = this.screenApi.getRemoteCanvas?.() ?? null;

        const srReady = isCanvasActive(srCanvas);
        const rawReady = rawCanvas instanceof HTMLCanvasElement && rawCanvas.width > 0 && rawCanvas.height > 0;

        if (sourceMode === 'sr') {
            if (srReady) {
                return { canvas: srCanvas, width: srCanvas.width, height: srCanvas.height, kind: 'sr' };
            }
            return null;
        }

        if (sourceMode === 'raw') {
            if (rawReady) {
                return { canvas: rawCanvas, width: rawCanvas.width, height: rawCanvas.height, kind: 'raw' };
            }
            return null;
        }

        // auto: 优先使用激活中的超分画布，否则回退到原始流画布
        if (srReady) {
            return { canvas: srCanvas, width: srCanvas.width, height: srCanvas.height, kind: 'sr' };
        }
        if (rawReady) {
            return { canvas: rawCanvas, width: rawCanvas.width, height: rawCanvas.height, kind: 'raw' };
        }
        return null;
    }

    /**
     * 获取当前有效画布在视口中的真实视频内容矩形（用于框选坐标映射）
     * @param {'auto' | 'raw' | 'sr'} [sourceMode]
     * @returns {{
     *   rect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
     *   visibleRect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
     *   width: number,
     *   height: number,
     *   kind: 'sr' | 'raw',
     * } | null}
     */
    getDisplayInfo(sourceMode = 'auto') {
        const target = this.resolve(sourceMode);
        if (!target) return null;
        const { rect, visibleRect } = getRenderedCanvasRect(target.canvas);
        return {
            rect,
            visibleRect,
            width: target.width,
            height: target.height,
            kind: target.kind,
        };
    }

    /**
     * 在 rAF 时机将当前画面（或指定像素选区）绘制到独立 2D Canvas，供截图导出
     * @param {{
     *   sourceMode?: 'auto' | 'raw' | 'sr',
     *   cropRect?: { x: number, y: number, width: number, height: number } | null,
     * }} [options]
     * @returns {Promise<{ canvas: HTMLCanvasElement, width: number, height: number, kind: 'sr' | 'raw' }>}
     */
    async captureToCanvas({ sourceMode = 'auto', cropRect = null } = {}) {
        await nextAnimationFrame();

        const target = this.resolve(sourceMode);
        if (!target) {
            throw new Error('No active video canvas available.');
        }

        let sx = 0;
        let sy = 0;
        let sw = target.width;
        let sh = target.height;

        if (cropRect) {
            sx = Math.max(0, Math.min(target.width - 1, Math.round(cropRect.x)));
            sy = Math.max(0, Math.min(target.height - 1, Math.round(cropRect.y)));
            sw = Math.max(1, Math.min(target.width - sx, Math.round(cropRect.width)));
            sh = Math.max(1, Math.min(target.height - sy, Math.round(cropRect.height)));
        }

        const out = document.createElement('canvas');
        out.width = sw;
        out.height = sh;

        const ctx = out.getContext('2d');
        if (!ctx) {
            throw new Error('Failed to acquire 2D canvas context.');
        }
        ctx.drawImage(target.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

        return { canvas: out, width: sw, height: sh, kind: target.kind };
    }

    /**
     * 抓取一帧供 WebCodecs VideoEncoder 使用的 VideoFrame（调用方负责 close()）
     * @param {{
     *   sourceMode?: 'auto' | 'raw' | 'sr',
     *   timestampUs: number,
     *   durationUs?: number,
     *   targetWidth?: number,
     *   targetHeight?: number,
     * }} options
     * @returns {VideoFrame | null}
     */
    grabVideoFrame({ sourceMode = 'auto', timestampUs, durationUs, targetWidth, targetHeight }) {
        const target = this.resolve(sourceMode);
        if (!target) return null;

        const codedW = toEvenDimension(targetWidth ?? target.width);
        const codedH = toEvenDimension(targetHeight ?? target.height);

        const init = durationUs !== undefined
            ? { timestamp: timestampUs, duration: durationUs }
            : { timestamp: timestampUs };

        // 尺寸完全匹配且均为偶数时直接零拷贝构造 VideoFrame
        if (target.width === codedW && target.height === codedH) {
            return new VideoFrame(target.canvas, init);
        }

        // 否则通过复用的 2D 中转画布做等比居中绘制（兼容奇数尺寸与 letterbox 模式）
        const staging = this.#drawToStaging(target.canvas, target.width, target.height, codedW, codedH);
        return new VideoFrame(staging, init);
    }

    /**
     * 将当前源画面绘制到复用的 2D 中转画布（也供 MediaRecorder letterbox 模式复用）
     * @param {HTMLCanvasElement} sourceCanvas
     * @param {number} srcW
     * @param {number} srcH
     * @param {number} dstW
     * @param {number} dstH
     * @returns {HTMLCanvasElement}
     */
    #drawToStaging(sourceCanvas, srcW, srcH, dstW, dstH) {
        if (!this.stagingCanvas) {
            this.stagingCanvas = document.createElement('canvas');
            this.stagingCtx = this.stagingCanvas.getContext('2d', { alpha: false });
        }
        if (this.stagingCanvas.width !== dstW || this.stagingCanvas.height !== dstH) {
            this.stagingCanvas.width = dstW;
            this.stagingCanvas.height = dstH;
        }

        const ctx = this.stagingCtx;
        if (ctx) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, dstW, dstH);

            const scale = Math.min(dstW / srcW, dstH / srcH);
            const drawW = Math.round(srcW * scale);
            const drawH = Math.round(srcH * scale);
            const offsetX = Math.floor((dstW - drawW) / 2);
            const offsetY = Math.floor((dstH - drawH) / 2);

            ctx.drawImage(sourceCanvas, 0, 0, srcW, srcH, offsetX, offsetY, drawW, drawH);
        }
        return this.stagingCanvas;
    }

    dispose() {
        if (this.stagingCanvas) {
            this.stagingCanvas.width = 0;
            this.stagingCanvas.height = 0;
            this.stagingCanvas = null;
            this.stagingCtx = null;
        }
    }
}