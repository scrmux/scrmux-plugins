// plugins/capture-studio/core/engines/mediarecorder.js
import { toEvenDimension } from '../frame-source.js';

const MIME_CANDIDATES = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
];

function selectRecorderMime() {
    if (typeof MediaRecorder === 'undefined') {
        throw new Error('MediaRecorder is not supported in this browser.');
    }
    for (const item of MIME_CANDIDATES) {
        if (MediaRecorder.isTypeSupported(item.mime)) {
            return item;
        }
    }
    return { mime: '', ext: 'webm' };
}

/**
 * MediaRecorder 降级引擎（供非 HTTPS 局域网 IP 访问或不支持 WebCodecs 的浏览器兜底）：
 * - 通过内部 2D 画布承接 srCanvas/remoteCanvas 自动切换与 letterbox 绘制
 * - 完整支持普通录屏、暂停/恢复与分辨率切换分段
 * - 明确声明 supportsInstantReplay = false，避免不可靠切片拼接
 */
export class MediaRecorderEngine {
    static isSupported() {
        return Boolean(
            typeof MediaRecorder !== 'undefined' &&
            typeof HTMLCanvasElement !== 'undefined' &&
            typeof HTMLCanvasElement.prototype.captureStream === 'function'
        );
    }

    /**
     * @param {{
     *   frameSource: import('../frame-source.js').FrameSource,
     *   onAutoSegment?: (result: import('./webcodecs.js').VideoCaptureResult) => void,
     *   onError?: (err: Error) => void,
     * }} deps
     */
    constructor({ frameSource, onAutoSegment, onError }) {
        /** @type {'mediarecorder'} */
        this.name = 'mediarecorder';
        this.supportsInstantReplay = false;

        this.frameSource = frameSource;
        this.onAutoSegment = typeof onAutoSegment === 'function' ? onAutoSegment : () => { };
        this.onError = typeof onError === 'function' ? onError : () => { };

        /** @type {'auto' | 'raw' | 'sr'} */
        this.sourceMode = 'auto';
        this.fps = 30;
        this.bitrate = 8_000_000;
        /** @type {'split' | 'letterbox'} */
        this.resolutionPolicy = 'split';

        /** @type {'idle' | 'recording' | 'paused'} */
        this.recordingState = 'idle';
        /** @type {MediaRecorder | null} */
        this.recorder = null;
        /** @type {MediaStream | null} */
        this.stream = null;
        /** @type {HTMLCanvasElement | null} */
        this.captureCanvas = null;
        /** @type {CanvasRenderingContext2D | null} */
        this.captureCtx = null;

        this.codedWidth = 0;
        this.codedHeight = 0;
        this.mimeType = 'video/webm';
        this.ext = 'webm';

        /** @type {Blob[]} */
        this.chunks = [];
        this.totalBytes = 0;
        this.rafId = 0;
        this.lastDrawMs = 0;

        this.elapsedMs = 0;
        this.segmentStartMs = 0;
        this.reconfiguring = false;
        this.destroyed = false;
    }

    /**
     * @param {{
     *   sourceMode?: 'auto' | 'raw' | 'sr',
     *   fps?: number,
     *   bitrateMbps?: number,
     *   resolutionPolicy?: 'split' | 'letterbox',
     * }} [options]
     */
    async startRecording(options = {}) {
        if (this.destroyed) throw new Error('Capture engine has been destroyed.');
        if (this.recordingState !== 'idle') {
            throw new Error('Recording is already active.');
        }

        if (options.sourceMode) this.sourceMode = options.sourceMode;
        if (options.fps) this.fps = Math.max(15, Math.min(60, Number(options.fps) || 30));
        if (options.bitrateMbps) {
            this.bitrate = Math.max(1, Number(options.bitrateMbps) || 8) * 1_000_000;
        }
        if (options.resolutionPolicy) this.resolutionPolicy = options.resolutionPolicy;

        const target = this.frameSource.resolve(this.sourceMode);
        if (!target) {
            throw new Error('No active video canvas available for capture.');
        }

        this.#startSession(toEvenDimension(target.width), toEvenDimension(target.height));
    }

    pauseRecording() {
        if (this.recordingState !== 'recording' || !this.recorder) return;
        if (this.recorder.state === 'recording') {
            this.recorder.pause();
            this.elapsedMs += performance.now() - this.segmentStartMs;
            this.recordingState = 'paused';
        }
    }

    resumeRecording() {
        if (this.recordingState !== 'paused' || !this.recorder) return;
        if (this.recorder.state === 'paused') {
            this.recorder.resume();
            this.segmentStartMs = performance.now();
            this.recordingState = 'recording';
        }
    }

    async stopRecording() {
        if (this.recordingState === 'idle' || !this.recorder) return null;
        return this.#stopCurrentSession();
    }

    async startReplayBuffer() {
        throw new Error('Instant Replay requires WebCodecs over HTTPS (Secure Context).');
    }

    async saveReplay() {
        return null;
    }

    stopReplayBuffer() {
        // no-op
    }

    async handleResolutionChange(width, height) {
        if (this.destroyed || this.recordingState === 'idle' || this.reconfiguring) return;

        const nextW = toEvenDimension(width);
        const nextH = toEvenDimension(height);
        if (nextW === this.codedWidth && nextH === this.codedHeight) return;

        if (this.resolutionPolicy === 'letterbox') {
            return;
        }

        this.reconfiguring = true;
        try {
            const wasPaused = this.recordingState === 'paused';
            const segment = await this.#stopCurrentSession();
            if (segment) {
                this.onAutoSegment(segment);
            }
            if (!this.destroyed) {
                this.#startSession(nextW, nextH);
                if (wasPaused) {
                    this.pauseRecording();
                }
            }
        } catch (err) {
            this.onError(err instanceof Error ? err : new Error(String(err)));
        } finally {
            this.reconfiguring = false;
        }
    }

    getStats() {
        const liveDuration = this.recordingState === 'recording'
            ? this.elapsedMs + (performance.now() - this.segmentStartMs)
            : this.elapsedMs;
        return {
            recordingState: this.recordingState,
            recordingDurationMs: Math.max(0, Math.round(liveDuration)),
            recordingBytes: this.totalBytes,
            replayActive: false,
            replayDurationSec: 0,
            replayBytes: 0,
        };
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.#cleanupResources();
        this.recordingState = 'idle';
    }

    // =========================================================================
    // 内部录制会话与绘制泵
    // =========================================================================

    #startSession(width, height) {
        const selected = selectRecorderMime();
        this.mimeType = selected.mime || 'video/webm';
        this.ext = selected.ext;
        this.codedWidth = width;
        this.codedHeight = height;

        this.captureCanvas = document.createElement('canvas');
        this.captureCanvas.width = width;
        this.captureCanvas.height = height;
        this.captureCtx = this.captureCanvas.getContext('2d', { alpha: false });

        this.#drawCurrentFrame();
        this.stream = this.captureCanvas.captureStream(this.fps);

        /** @type {MediaRecorderOptions} */
        const recorderOptions = { videoBitsPerSecond: this.bitrate };
        if (selected.mime) {
            recorderOptions.mimeType = selected.mime;
        }

        this.chunks = [];
        this.totalBytes = 0;
        this.elapsedMs = 0;
        this.segmentStartMs = performance.now();

        this.recorder = new MediaRecorder(this.stream, recorderOptions);
        this.recorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
                this.chunks.push(event.data);
                this.totalBytes += event.data.size;
            }
        };
        this.recorder.onerror = (event) => {
            const rawErr = /** @type {any} */ (event)?.error;
            const err = rawErr instanceof Error ? rawErr : new Error('MediaRecorder error.');
            this.onError(err);
        };

        this.recorder.start(1000);
        this.recordingState = 'recording';
        this.#startDrawPump();
    }

    /**
     * @returns {Promise<import('./webcodecs.js').VideoCaptureResult | null>}
     */
    #stopCurrentSession() {
        const recorder = this.recorder;
        if (!recorder) return Promise.resolve(null);

        if (this.recordingState === 'recording') {
            this.elapsedMs += performance.now() - this.segmentStartMs;
        }
        const durationMs = Math.max(0, Math.round(this.elapsedMs));
        const width = this.codedWidth;
        const height = this.codedHeight;
        const mimeType = recorder.mimeType || this.mimeType;
        const ext = this.ext;

        return new Promise((resolve) => {
            const finish = () => {
                const blobs = this.chunks;
                this.#cleanupResources();
                this.recordingState = 'idle';

                if (blobs.length === 0) {
                    resolve(null);
                    return;
                }
                const blob = new Blob(blobs, { type: mimeType });
                resolve({ blob, mimeType, ext, width, height, durationMs });
            };

            if (recorder.state === 'inactive') {
                finish();
                return;
            }
            recorder.addEventListener('stop', finish, { once: true });
            try {
                recorder.stop();
            } catch {
                finish();
            }
        });
    }

    #drawCurrentFrame() {
        if (!this.captureCtx || !this.captureCanvas) return;
        const target = this.frameSource.resolve(this.sourceMode);
        if (!target) return;

        const dstW = this.captureCanvas.width;
        const dstH = this.captureCanvas.height;
        const ctx = this.captureCtx;

        if (target.width === dstW && target.height === dstH) {
            ctx.drawImage(target.canvas, 0, 0);
            return;
        }

        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, dstW, dstH);
        const scale = Math.min(dstW / target.width, dstH / target.height);
        const drawW = Math.round(target.width * scale);
        const drawH = Math.round(target.height * scale);
        const ox = Math.floor((dstW - drawW) / 2);
        const oy = Math.floor((dstH - drawH) / 2);
        ctx.drawImage(target.canvas, 0, 0, target.width, target.height, ox, oy, drawW, drawH);
    }

    #startDrawPump() {
        if (this.rafId) return;
        const minIntervalMs = 1000 / this.fps;

        const tick = (now) => {
            if (!this.recorder || this.recorder.state === 'inactive' || this.destroyed) {
                this.rafId = 0;
                return;
            }
            this.rafId = requestAnimationFrame(tick);

            if (this.recordingState !== 'recording') return;
            if (this.lastDrawMs > 0 && now - this.lastDrawMs < minIntervalMs * 0.9) return;
            this.lastDrawMs = now;
            this.#drawCurrentFrame();
        };

        this.rafId = requestAnimationFrame(tick);
    }

    #cleanupResources() {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }
        if (this.stream) {
            for (const track of this.stream.getTracks()) {
                try {
                    track.stop();
                } catch {
                    // ignore
                }
            }
            this.stream = null;
        }
        this.recorder = null;
        if (this.captureCanvas) {
            this.captureCanvas.width = 0;
            this.captureCanvas.height = 0;
            this.captureCanvas = null;
            this.captureCtx = null;
        }
        this.chunks = [];
        this.totalBytes = 0;
    }
}