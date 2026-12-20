// plugins/capture-studio/ui/preview-toast.js
import {
    canCopyImageToClipboard,
    copyImageBlob,
    downloadBlob,
} from '../core/screenshot.js';

/**
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * 截图与视频导出完成后的右下角预览卡片
 */
export class PreviewToast {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   cloneTemplate: (templateId: string) => DocumentFragment,
     *   onNotify?: (message: string) => void,
     * }} deps
     */
    constructor({ overlay, cloneTemplate, onNotify }) {
        this.overlay = overlay;
        this.cloneTemplate = cloneTemplate;
        this.onNotify = typeof onNotify === 'function' ? onNotify : () => { };

        /** @type {HTMLElement | null} */
        this.toastEl = null;
        /** @type {string | null} */
        this.objectUrl = null;
        /** @type {ReturnType<typeof setTimeout> | null} */
        this.hideTimer = null;
    }

    /**
     * @param {{
     *   kind: 'image' | 'video',
     *   title: string,
     *   blob: Blob,
     *   filename: string,
     *   width: number,
     *   height: number,
     *   durationMs?: number,
     *   autoHideMs?: number,
     * }} payload
     */
    show({ kind, title, blob, filename, width, height, durationMs, autoHideMs = 5500 }) {
        this.dismiss();

        const frag = this.cloneTemplate('tpl-cap-preview-toast');
        const toast = /** @type {HTMLElement | null} */ (frag.firstElementChild);
        if (!toast) return;

        const thumbImg = /** @type {HTMLImageElement | null} */ (toast.querySelector('[data-cap-el="thumbImg"]'));
        const videoIcon = /** @type {HTMLElement | null} */ (toast.querySelector('[data-cap-el="videoIcon"]'));
        const titleEl = /** @type {HTMLElement | null} */ (toast.querySelector('[data-cap-field="title"]'));
        const metaEl = /** @type {HTMLElement | null} */ (toast.querySelector('[data-cap-field="meta"]'));
        const copyBtn = /** @type {HTMLButtonElement | null} */ (toast.querySelector('[data-cap-action="copy"]'));
        const downloadBtn = /** @type {HTMLButtonElement | null} */ (toast.querySelector('[data-cap-action="download"]'));
        const closeBtn = /** @type {HTMLButtonElement | null} */ (toast.querySelector('[data-cap-action="close"]'));

        if (kind === 'image') {
            const url = URL.createObjectURL(blob);
            this.objectUrl = url;
            if (thumbImg) {
                thumbImg.src = url;
                thumbImg.hidden = false;
            }
            if (videoIcon) videoIcon.hidden = true;
        } else {
            if (thumbImg) thumbImg.hidden = true;
            if (videoIcon) videoIcon.hidden = false;
        }

        if (titleEl) titleEl.textContent = title;
        if (metaEl) {
            const parts = [`${width} × ${height}`];
            if (kind === 'video' && typeof durationMs === 'number') {
                parts.push(formatDuration(durationMs));
            }
            parts.push(formatBytes(blob.size));
            metaEl.textContent = parts.join(' · ');
        }

        const allowCopy = kind === 'image' && canCopyImageToClipboard();
        if (copyBtn) {
            if (!allowCopy) {
                copyBtn.hidden = true;
            } else {
                copyBtn.addEventListener('click', async () => {
                    copyBtn.disabled = true;
                    try {
                        await copyImageBlob(blob);
                        this.onNotify('Copied screenshot to clipboard');
                        this.dismiss();
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        this.onNotify(`Copy failed: ${msg}`);
                        copyBtn.disabled = false;
                    }
                });
            }
        }

        if (downloadBtn) {
            downloadBtn.addEventListener('click', () => {
                downloadBlob(blob, filename);
                this.dismiss();
            });
        }

        if (closeBtn) {
            closeBtn.addEventListener('click', () => this.dismiss());
        }

        const scheduleDismiss = () => {
            this.#clearTimer();
            if (autoHideMs > 0) {
                this.hideTimer = setTimeout(() => this.dismiss(), autoHideMs);
            }
        };

        toast.addEventListener('pointerenter', () => this.#clearTimer());
        toast.addEventListener('pointerleave', scheduleDismiss);
        // 阻止点击卡片穿透到底层画布触发远端点击
        toast.addEventListener('pointerdown', (e) => e.stopPropagation());

        this.toastEl = toast;
        this.overlay.appendChild(toast);
        scheduleDismiss();
    }

    dismiss() {
        this.#clearTimer();
        if (this.toastEl) {
            this.toastEl.remove();
            this.toastEl = null;
        }
        if (this.objectUrl) {
            URL.revokeObjectURL(this.objectUrl);
            this.objectUrl = null;
        }
    }

    destroy() {
        this.dismiss();
    }

    #clearTimer() {
        if (this.hideTimer !== null) {
            clearTimeout(this.hideTimer);
            this.hideTimer = null;
        }
    }
}