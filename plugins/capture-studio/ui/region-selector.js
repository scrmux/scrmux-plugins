// plugins/capture-studio/ui/region-selector.js

/**
 * @typedef {Object} CropRect
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

const MIN_SELECTION_CSS_PX = 8;

/**
 * 拖拽框选区域截图控制器（挂载到插件 Overlay 层）
 */
export class RegionSelector {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   frameSource: import('../core/frame-source.js').FrameSource,
     *   cloneTemplate: (templateId: string) => DocumentFragment,
     *   signal?: AbortSignal,
     * }} deps
     */
    constructor({ overlay, frameSource, cloneTemplate, signal }) {
        this.overlay = overlay;
        this.frameSource = frameSource;
        this.cloneTemplate = cloneTemplate;
        this.parentSignal = signal ?? null;

        /** @type {AbortController | null} */
        this.activeAbort = null;
        /** @type {HTMLElement | null} */
        this.rootEl = null;
        /** @type {((rect: CropRect | null) => void) | null} */
        this.pendingResolve = null;

        if (this.parentSignal) {
            this.parentSignal.addEventListener('abort', () => this.cancel(), { once: true });
        }
    }

    /**
     * 拉起框选遮罩，返回基于视频画布真实像素坐标的裁剪矩形；取消返回 null
     * @param {'auto' | 'raw' | 'sr'} [sourceMode]
     * @returns {Promise<CropRect | null>}
     */
    select(sourceMode = 'auto') {
        if (this.parentSignal?.aborted) {
            return Promise.resolve(null);
        }

        // 若已有进行中的框选，先取消旧会话
        this.cancel();

        const display = this.frameSource.getDisplayInfo(sourceMode);
        if (!display || display.rect.width <= 0 || display.rect.height <= 0) {
            return Promise.resolve(null);
        }

        const frag = this.cloneTemplate('tpl-cap-region-selector');
        const root = /** @type {HTMLElement | null} */ (frag.firstElementChild);
        if (!root) {
            return Promise.resolve(null);
        }

        const idleDim = /** @type {HTMLElement | null} */ (root.querySelector('[data-cap-el="idleDim"]'));
        const box = /** @type {HTMLElement | null} */ (root.querySelector('[data-cap-el="box"]'));
        const sizeLabel = /** @type {HTMLElement | null} */ (root.querySelector('[data-cap-field="sizeLabel"]'));
        const cancelBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-cap-action="cancel"]'));

        const abort = new AbortController();
        const { signal } = abort;
        this.activeAbort = abort;
        this.rootEl = root;
        this.overlay.appendChild(root);

        const canvasRect = display.rect;
        const clampRect = display.visibleRect || display.rect;
        const scaleX = display.width / canvasRect.width;
        const scaleY = display.height / canvasRect.height;

        /**
         * @param {number} clientX
         * @param {number} clientY
         */
        const clampToCanvas = (clientX, clientY) => ({
            x: Math.max(clampRect.left, Math.min(clampRect.right, clientX)),
            y: Math.max(clampRect.top, Math.min(clampRect.bottom, clientY)),
        });

        return new Promise((resolve) => {
            this.pendingResolve = resolve;

            /** @type {number | null} */
            let activePointerId = null;
            let startX = 0;
            let startY = 0;
            let curX = 0;
            let curY = 0;

            /** @param {CropRect | null} result */
            const finish = (result) => {
                if (this.activeAbort === abort) {
                    this.activeAbort = null;
                }
                if (this.rootEl === root) {
                    this.rootEl = null;
                }
                const done = this.pendingResolve;
                this.pendingResolve = null;

                abort.abort();
                root.remove();
                done?.(result);
            };

            const updateBox = () => {
                const rootRect = root.getBoundingClientRect();
                const left = Math.min(startX, curX);
                const top = Math.min(startY, curY);
                const cssW = Math.abs(curX - startX);
                const cssH = Math.abs(curY - startY);

                if (box) {
                    box.hidden = false;
                    box.style.left = `${left - rootRect.left}px`;
                    box.style.top = `${top - rootRect.top}px`;
                    box.style.width = `${cssW}px`;
                    box.style.height = `${cssH}px`;
                }
                if (idleDim) {
                    idleDim.hidden = true;
                }
                if (sizeLabel) {
                    const realW = Math.round(cssW * scaleX);
                    const realH = Math.round(cssH * scaleY);
                    sizeLabel.textContent = `${realW} × ${realH}`;
                    sizeLabel.style.top = top < 34 ? '6px' : '-28px';
                }
            };

            if (cancelBtn) {
                cancelBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    finish(null);
                }, { signal });
            }

            document.addEventListener(
                'keydown',
                /** @param {KeyboardEvent} e */
                (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        finish(null);
                    }
                },
                { capture: true, signal }
            );

            root.addEventListener(
                'pointerdown',
                /** @param {PointerEvent} e */
                (e) => {
                    if (e.target instanceof Element && e.target.closest('[data-cap-action="cancel"]')) {
                        return;
                    }
                    if (e.pointerType === 'mouse' && e.button !== 0) {
                        if (e.button === 2) {
                            e.preventDefault();
                            finish(null);
                        }
                        return;
                    }
                    e.preventDefault();
                    e.stopPropagation();

                    const pt = clampToCanvas(e.clientX, e.clientY);
                    activePointerId = e.pointerId;
                    startX = pt.x;
                    startY = pt.y;
                    curX = pt.x;
                    curY = pt.y;

                    try {
                        root.setPointerCapture(e.pointerId);
                    } catch {
                        // ignore
                    }
                    updateBox();
                },
                { signal }
            );

            root.addEventListener(
                'pointermove',
                /** @param {PointerEvent} e */
                (e) => {
                    if (e.pointerId !== activePointerId) return;
                    e.preventDefault();
                    const pt = clampToCanvas(e.clientX, e.clientY);
                    curX = pt.x;
                    curY = pt.y;
                    updateBox();
                },
                { signal }
            );

            /** @param {PointerEvent} e */
            const endSelection = (e) => {
                if (e.pointerId !== activePointerId) return;
                activePointerId = null;

                if (root.hasPointerCapture(e.pointerId)) {
                    root.releasePointerCapture(e.pointerId);
                }

                const pt = clampToCanvas(e.clientX, e.clientY);
                curX = pt.x;
                curY = pt.y;

                const cssW = Math.abs(curX - startX);
                const cssH = Math.abs(curY - startY);
                if (cssW < MIN_SELECTION_CSS_PX || cssH < MIN_SELECTION_CSS_PX) {
                    finish(null);
                    return;
                }

                const left = Math.min(startX, curX);
                const top = Math.min(startY, curY);

                finish({
                    x: Math.round((left - canvasRect.left) * scaleX),
                    y: Math.round((top - canvasRect.top) * scaleY),
                    width: Math.max(1, Math.round(cssW * scaleX)),
                    height: Math.max(1, Math.round(cssH * scaleY)),
                });
            };

            root.addEventListener('pointerup', endSelection, { signal });
            root.addEventListener('pointercancel', () => finish(null), { signal });
            root.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                finish(null);
            }, { signal });
        });
    }

    cancel() {
        if (this.activeAbort) {
            this.activeAbort.abort();
            this.activeAbort = null;
        }
        if (this.rootEl) {
            this.rootEl.remove();
            this.rootEl = null;
        }
        if (this.pendingResolve) {
            const done = this.pendingResolve;
            this.pendingResolve = null;
            done(null);
        }
    }

    destroy() {
        this.cancel();
    }
}