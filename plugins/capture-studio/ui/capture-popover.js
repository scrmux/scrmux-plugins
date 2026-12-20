// plugins/capture-studio/ui/capture-popover.js

const POPOVER_GAP = 10;
const VIEWPORT_MARGIN = 12;

const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
const ICON_RESUME = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

/**
 * @param {number} ms
 * @returns {string}
 */
function formatClock(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * @param {number} bytes
 * @returns {string}
 */
function formatSize(bytes) {
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.round(bytes / 1024)} KB`;
}

/**
 * @typedef {Object} CaptureStats
 * @property {'idle' | 'recording' | 'paused'} recordingState
 * @property {number} recordingDurationMs
 * @property {number} recordingBytes
 * @property {boolean} replayActive
 * @property {number} replayDurationSec
 * @property {number} replayBytes
 */

/**
 * @typedef {Object} PopoverActions
 * @property {() => void} onShotFull
 * @property {() => void} onShotRegion
 * @property {() => void} onRecStart
 * @property {() => void} onRecPauseToggle
 * @property {() => void} onRecStop
 * @property {() => void} onReplayToggle
 * @property {() => void} onReplaySave
 */

/**
 * 主控浮层 + 角落状态胶囊 + 工具栏按钮状态角标控制器
 */
export class CapturePopover {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   anchorButton: HTMLButtonElement,
     *   cloneTemplate: (templateId: string) => DocumentFragment,
     *   engineName: 'webcodecs' | 'mediarecorder',
     *   supportsReplay: boolean,
     *   actions: PopoverActions,
     *   signal?: AbortSignal,
     * }} deps
     */
    constructor({ overlay, anchorButton, cloneTemplate, engineName, supportsReplay, actions, signal }) {
        this.overlay = overlay;
        this.anchorButton = anchorButton;
        this.supportsReplay = supportsReplay;
        this.actions = actions;
        this.isOpen = false;
        this.abortController = new AbortController();

        if (signal) {
            if (signal.aborted) {
                this.abortController.abort();
            } else {
                signal.addEventListener('abort', () => this.destroy(), { once: true });
            }
        }

        const popFrag = cloneTemplate('tpl-cap-popover');
        const hudFrag = cloneTemplate('tpl-cap-hud-pill');

        this.popoverEl = /** @type {HTMLElement} */ (popFrag.firstElementChild);
        this.hudEl = /** @type {HTMLElement} */ (hudFrag.firstElementChild);
        this.popoverEl.hidden = true;

        // 浮层内部节点引用
        this.engineBadgeEl = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-field="engineBadge"]'));
        this.recMetaEl = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-field="recMeta"]'));
        this.recIdleRow = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-el="recIdleRow"]'));
        this.recActiveRow = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-el="recActiveRow"]'));
        this.pauseBtn = /** @type {HTMLButtonElement | null} */ (this.popoverEl.querySelector('[data-cap-field="pauseBtn"]'));

        this.replayMetaEl = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-field="replayMeta"]'));
        this.replayToggleBtn = /** @type {HTMLButtonElement | null} */ (this.popoverEl.querySelector('[data-cap-field="replayToggleBtn"]'));
        this.replaySaveBtn = /** @type {HTMLButtonElement | null} */ (this.popoverEl.querySelector('[data-cap-field="replaySaveBtn"]'));
        this.replayHintEl = /** @type {HTMLElement | null} */ (this.popoverEl.querySelector('[data-cap-field="replayHint"]'));

        // 角落胶囊节点引用
        this.recPillEl = /** @type {HTMLElement | null} */ (this.hudEl.querySelector('[data-cap-el="recPill"]'));
        this.recDotEl = /** @type {HTMLElement | null} */ (this.hudEl.querySelector('[data-cap-el="recDot"]'));
        this.pillTimeEl = /** @type {HTMLElement | null} */ (this.hudEl.querySelector('[data-cap-field="pillTime"]'));
        this.pillSizeEl = /** @type {HTMLElement | null} */ (this.hudEl.querySelector('[data-cap-field="pillSize"]'));
        this.pillPauseBtn = /** @type {HTMLButtonElement | null} */ (this.hudEl.querySelector('[data-cap-action="pill-pause"]'));
        this.replayPillEl = /** @type {HTMLButtonElement | null} */ (this.hudEl.querySelector('[data-cap-el="replayPill"]'));
        this.replayPillTimeEl = /** @type {HTMLElement | null} */ (this.hudEl.querySelector('[data-cap-field="replayPillTime"]'));

        if (this.engineBadgeEl) {
            this.engineBadgeEl.textContent = engineName === 'webcodecs' ? 'WebCodecs MP4' : 'MediaRecorder';
            this.engineBadgeEl.classList.toggle('scrmux-cap-badge--fallback', engineName !== 'webcodecs');
        }
        if (this.replayToggleBtn && !supportsReplay) {
            this.replayToggleBtn.disabled = true;
        }
        if (this.replayHintEl) {
            this.replayHintEl.hidden = supportsReplay;
        }

        this.#bindEvents();
        this.overlay.append(this.popoverEl, this.hudEl);
    }

    #bindEvents() {
        const { signal } = this.abortController;

        // 隔离浮层与胶囊上的指针事件，避免透传到底层串流画布
        this.popoverEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal });
        this.hudEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal });

        this.popoverEl.addEventListener('click', (e) => {
            if (!(e.target instanceof Element)) return;
            const btn = e.target.closest('[data-cap-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-cap-action');
            if (action === 'shot-full') {
                this.close();
                this.actions.onShotFull();
            } else if (action === 'shot-region') {
                this.close();
                this.actions.onShotRegion();
            } else if (action === 'rec-start') {
                this.actions.onRecStart();
            } else if (action === 'rec-pause') {
                this.actions.onRecPauseToggle();
            } else if (action === 'rec-stop') {
                this.actions.onRecStop();
            } else if (action === 'replay-toggle') {
                this.actions.onReplayToggle();
            } else if (action === 'replay-save') {
                this.actions.onReplaySave();
            }
        }, { signal });

        this.hudEl.addEventListener('click', (e) => {
            if (!(e.target instanceof Element)) return;
            const btn = e.target.closest('[data-cap-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-cap-action');
            if (action === 'pill-pause') {
                this.actions.onRecPauseToggle();
            } else if (action === 'pill-stop') {
                this.actions.onRecStop();
            } else if (action === 'pill-save-replay') {
                this.actions.onReplaySave();
            }
        }, { signal });

        document.addEventListener('pointerdown', (e) => {
            if (!this.isOpen) return;
            const target = e.target instanceof Node ? e.target : null;
            if (!target) return;
            if (this.popoverEl.contains(target) || this.anchorButton.contains(target)) {
                return;
            }
            this.close();
        }, { capture: true, signal });

        document.addEventListener(
            'keydown',
            /** @param {KeyboardEvent} e */
            (e) => {
                if (!this.isOpen) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    this.close();
                }
            },
            { capture: true, signal }
        );

        window.addEventListener('resize', () => {
            if (this.isOpen) this.reposition();
        }, { signal });
    }

    open() {
        if (this.isOpen) return;
        this.isOpen = true;
        this.popoverEl.hidden = false;
        this.anchorButton.classList.add('is-active');
        this.reposition();
    }

    close() {
        if (!this.isOpen) return;
        this.isOpen = false;
        this.popoverEl.hidden = true;
        this.anchorButton.classList.remove('is-active');
    }

    toggle() {
        if (this.isOpen) this.close();
        else this.open();
    }

    reposition() {
        if (!this.isOpen) return;

        const btnRect = this.anchorButton.getBoundingClientRect();
        const popRect = this.popoverEl.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const popW = popRect.width || 264;
        const popH = popRect.height || 260;

        let left = btnRect.left - popW - POPOVER_GAP;
        let top = btnRect.top + (btnRect.height - popH) / 2;

        // 左侧空间不足时放到右侧；左右都不够则放下方/上方
        if (left < VIEWPORT_MARGIN) {
            const rightCandidate = btnRect.right + POPOVER_GAP;
            if (rightCandidate + popW + VIEWPORT_MARGIN <= vw) {
                left = rightCandidate;
            } else {
                left = btnRect.left + (btnRect.width - popW) / 2;
                top = btnRect.bottom + POPOVER_GAP;
                if (top + popH + VIEWPORT_MARGIN > vh) {
                    top = btnRect.top - popH - POPOVER_GAP;
                }
            }
        }

        const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(vw - popW - VIEWPORT_MARGIN, left));
        const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(vh - popH - VIEWPORT_MARGIN, top));

        this.popoverEl.style.left = `${Math.round(clampedLeft)}px`;
        this.popoverEl.style.top = `${Math.round(clampedTop)}px`;
    }

    /**
     * 刷新浮层文案、角落状态胶囊及工具栏按钮角标
     * @param {CaptureStats} stats
     */
    updateState(stats) {
        const isRec = stats.recordingState === 'recording';
        const isPaused = stats.recordingState === 'paused';
        const isRecActive = isRec || isPaused;
        const clock = formatClock(stats.recordingDurationMs);
        const size = formatSize(stats.recordingBytes);

        // 1. 浮层 - 录屏区
        if (this.recIdleRow) this.recIdleRow.hidden = isRecActive;
        if (this.recActiveRow) this.recActiveRow.hidden = !isRecActive;
        if (this.pauseBtn) {
            this.pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
        }
        if (this.recMetaEl) {
            if (isRec) this.recMetaEl.textContent = `${clock} · ${size}`;
            else if (isPaused) this.recMetaEl.textContent = `Paused · ${clock}`;
            else this.recMetaEl.textContent = 'Idle';
        }

        // 2. 浮层 - 瞬时回放区
        if (this.replayToggleBtn) {
            this.replayToggleBtn.textContent = stats.replayActive ? 'Disable Buffer' : 'Enable Buffer';
            this.replayToggleBtn.classList.toggle('scrmux-cap-btn--danger', stats.replayActive);
        }
        if (this.replaySaveBtn) {
            this.replaySaveBtn.disabled = !stats.replayActive || stats.replayDurationSec < 0.5;
        }
        if (this.replayMetaEl) {
            if (!this.supportsReplay) {
                this.replayMetaEl.textContent = 'Unavailable';
            } else if (stats.replayActive) {
                const sec = Math.floor(stats.replayDurationSec);
                this.replayMetaEl.textContent = `${sec}s · ${formatSize(stats.replayBytes)}`;
            } else {
                this.replayMetaEl.textContent = 'Off';
            }
        }

        // 3. 屏幕角落胶囊
        this.hudEl.hidden = !isRecActive && !stats.replayActive;
        if (this.recPillEl) {
            this.recPillEl.hidden = !isRecActive;
        }
        if (this.recDotEl) {
            this.recDotEl.classList.toggle('scrmux-cap-dot--red', isRec);
            this.recDotEl.classList.toggle('scrmux-cap-dot--amber', isPaused);
            this.recDotEl.classList.toggle('scrmux-cap-dot--pulse', isRec);
        }
        if (this.pillTimeEl) this.pillTimeEl.textContent = clock;
        if (this.pillSizeEl) this.pillSizeEl.textContent = size;
        if (this.pillPauseBtn) {
            this.pillPauseBtn.innerHTML = isPaused ? ICON_RESUME : ICON_PAUSE;
            this.pillPauseBtn.title = isPaused ? 'Resume Recording' : 'Pause Recording';
        }

        if (this.replayPillEl) {
            this.replayPillEl.hidden = !stats.replayActive;
        }
        if (this.replayPillTimeEl) {
            this.replayPillTimeEl.textContent = `${Math.floor(stats.replayDurationSec)}s`;
        }

        // 4. 工具栏按钮角标
        this.anchorButton.classList.toggle('scrmux-cap-btn--recording', isRec);
        this.anchorButton.classList.toggle('scrmux-cap-btn--paused', isPaused);
        this.anchorButton.classList.toggle('scrmux-cap-btn--replay', !isRecActive && stats.replayActive);
    }

    destroy() {
        this.close();
        this.abortController.abort();
        this.anchorButton.classList.remove(
            'is-active',
            'scrmux-cap-btn--recording',
            'scrmux-cap-btn--paused',
            'scrmux-cap-btn--replay'
        );
        this.popoverEl.remove();
        this.hudEl.remove();
    }
}