// plugins/capture-studio/core/screenshot.js

/**
 * 格式化时间戳为 YYYYMMDD_HHMMSS
 * @param {Date} [date]
 * @returns {string}
 */
function formatTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return (
        `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
        `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
}

/**
 * 生成安全的下载文件名
 * @param {string | undefined | null} deviceLabel
 * @param {'shot' | 'region' | 'rec' | 'replay'} kind
 * @param {string} ext
 * @returns {string}
 */
export function buildCaptureFilename(deviceLabel, kind, ext) {
    const safeDevice = String(deviceLabel || 'remote')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28) || 'remote';
    const cleanExt = String(ext || 'bin').replace(/^\.+/, '').toLowerCase();
    return `scrmux_${safeDevice}_${kind}_${formatTimestamp()}.${cleanExt}`;
}

/**
 * 触发浏览器下载 Blob 文件
 * @param {Blob} blob
 * @param {string} filename
 */
export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // 延迟释放，避免部分移动浏览器尚未开始拉取对象 URL
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * 判断当前环境是否支持向剪贴板写入图片（要求 Secure Context + ClipboardItem）
 * @returns {boolean}
 */
export function canCopyImageToClipboard() {
    return Boolean(
        typeof window !== 'undefined' &&
        window.isSecureContext &&
        typeof ClipboardItem !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function'
    );
}

/**
 * 将 Canvas 编码为指定格式 Blob
 * @param {HTMLCanvasElement} canvas
 * @param {string} mimeType
 * @param {number} [quality]
 * @returns {Promise<Blob>}
 */
function canvasToBlob(canvas, mimeType, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob) resolve(blob);
                else reject(new Error(`Failed to encode image as ${mimeType}.`));
            },
            mimeType,
            quality
        );
    });
}

/**
 * 将任意图片 Blob 转为 PNG（供 ClipboardItem 安全写入）
 * @param {Blob} blob
 * @returns {Promise<Blob>}
 */
async function ensurePngBlob(blob) {
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    try {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Failed to acquire 2D context for PNG conversion.');
        ctx.drawImage(bitmap, 0, 0);
        return await canvasToBlob(canvas, 'image/png');
    } finally {
        bitmap.close();
    }
}

/**
 * 复制图片 Blob 到系统剪贴板（自动转换非 PNG 格式）
 * @param {Blob} blob
 * @returns {Promise<void>}
 */
export async function copyImageBlob(blob) {
    if (!canCopyImageToClipboard()) {
        throw new Error('Image clipboard requires HTTPS (Secure Context).');
    }
    const pngBlob = await ensurePngBlob(blob);
    await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngBlob }),
    ]);
}

/**
 * @typedef {Object} ScreenshotResult
 * @property {Blob} blob
 * @property {number} width
 * @property {number} height
 * @property {string} mimeType
 * @property {string} ext
 * @property {string} filename
 * @property {'sr' | 'raw'} kind
 */

/**
 * 执行无 UI 截图（全画布或指定像素选区）
 * @param {{
 *   frameSource: import('./frame-source.js').FrameSource,
 *   sourceMode?: 'auto' | 'raw' | 'sr',
 *   format?: 'png' | 'webp',
 *   quality?: number,
 *   cropRect?: { x: number, y: number, width: number, height: number } | null,
 *   deviceLabel?: string | null,
 * }} options
 * @returns {Promise<ScreenshotResult>}
 */
export async function takeScreenshot({
    frameSource,
    sourceMode = 'auto',
    format = 'png',
    quality = 0.92,
    cropRect = null,
    deviceLabel = 'remote',
}) {
    const { canvas, width, height, kind } = await frameSource.captureToCanvas({
        sourceMode,
        cropRect,
    });

    const isWebp = format === 'webp';
    const mimeType = isWebp ? 'image/webp' : 'image/png';
    const ext = isWebp ? 'webp' : 'png';

    let blob = await canvasToBlob(canvas, mimeType, isWebp ? quality : undefined);
    let finalExt = ext;
    let finalMime = mimeType;

    // 极少数环境不支持 WebP 编码时会静默回退为 PNG，同步修正后缀
    if (blob.type === 'image/png' && isWebp) {
        finalExt = 'png';
        finalMime = 'image/png';
    }

    const filename = buildCaptureFilename(deviceLabel, cropRect ? 'region' : 'shot', finalExt);

    return {
        blob,
        width,
        height,
        mimeType: finalMime,
        ext: finalExt,
        filename,
        kind,
    };
}