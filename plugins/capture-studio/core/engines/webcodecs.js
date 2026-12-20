// plugins/capture-studio/core/engines/webcodecs.js
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { toEvenDimension } from '../frame-source.js';
import { ReplayBuffer } from '../replay-buffer.js';

/**
 * 候选编码配置（优先高 Profile H.264 硬件加速，兼容 4K60 -> 1080p60 -> 基础档位，最终兜底 VP9）
 * @type {Array<{ codec: string, muxerCodec: 'avc' | 'vp9' | 'av1', isAvc: boolean }>}
 */
const CODEC_CANDIDATES = [
    { codec: 'avc1.640034', muxerCodec: 'avc', isAvc: true }, // High Profile L5.2 (4K60)
    { codec: 'avc1.640033', muxerCodec: 'avc', isAvc: true }, // High Profile L5.1 (4K30 / 2K60)
    { codec: 'avc1.64002a', muxerCodec: 'avc', isAvc: true }, // High Profile L4.2 (1080p60)
    { codec: 'avc1.4d002a', muxerCodec: 'avc', isAvc: true }, // Main Profile L4.2
    { codec: 'avc1.42e02a', muxerCodec: 'avc', isAvc: true }, // Constrained Baseline L4.2
    { codec: 'avc1.42001f', muxerCodec: 'avc', isAvc: true }, // Baseline L3.1 (720p)
    { codec: 'vp09.00.41.08', muxerCodec: 'vp9', isAvc: false }, // VP9 兜底
];

const MAX_ENCODE_QUEUE_SIZE = 3;
const KEYFRAME_INTERVAL_SEC = 2;

/**
 * 为当前分辨率和帧率探测浏览器支持的最佳 VideoEncoder 配置
 * @param {{ width: number, height: number, fps: number, bitrate: number }} params
 */
async function selectEncoderConfig({ width, height, fps, bitrate }) {
    /** @type {HardwareAcceleration[]} */
    const accelModes = ['prefer-hardware', 'no-preference'];

    for (const hardwareAcceleration of accelModes) {
        for (const candidate of CODEC_CANDIDATES) {
            /** @type {VideoEncoderConfig} */
            const config = {
                codec: candidate.codec,
                width,
                height,
                bitrate,
                framerate: fps,
                hardwareAcceleration,
                latencyMode: 'realtime',
                ...(candidate.isAvc ? { avc: { format: 'avc' } } : {}),
            };
            try {
                const support = await VideoEncoder.isConfigSupported(config);
                if (support.supported) {
                    return {
                        config: support.config || config,
                        muxerCodec: candidate.muxerCodec,
                    };
                }
            } catch {
                // 尝试下一个候选编码器
            }
        }
    }

    throw new Error(`No supported WebCodecs VideoEncoder configuration for ${width}x${height}@${fps}fps.`);
}

/**
 * @typedef {Object} VideoCaptureResult
 * @property {Blob} blob
 * @property {string} mimeType
 * @property {string} ext
 * @property {number} width
 * @property {number} height
 * @property {number} durationMs
 */

/**
 * WebCodecs + mp4-muxer 主录制引擎：
 * - 单 VideoEncoder 管线同时驱动「普通录屏」与「瞬时回放」
 * - 支持暂停/恢复（时间戳无缝衔接）
 * - 支持分辨率变化时自动分段保存（split）或居中黑边保持单文件（letterbox）
 */
export class WebCodecsEngine {
    static isSupported() {
        return Boolean(
            typeof window !== 'undefined' &&
            window.isSecureContext &&
            typeof VideoEncoder === 'function' &&
            typeof VideoFrame === 'function' &&
            typeof EncodedVideoChunk === 'function'
        );
    }

    /**
     * @param {{
     *   frameSource: import('../frame-source.js').FrameSource,
     *   onAutoSegment?: (result: VideoCaptureResult) => void,
     *   onError?: (err: Error) => void,
     * }} deps
     */
    constructor({ frameSource, onAutoSegment, onError }) {
        /** @type {'webcodecs'} */
        this.name = 'webcodecs';
        this.supportsInstantReplay = true;

        this.frameSource = frameSource;
        this.onAutoSegment = typeof onAutoSegment === 'function' ? onAutoSegment : () => { };
        this.onError = typeof onError === 'function' ? onError : () => { };

        // 编码器与帧泵状态
        /** @type {VideoEncoder | null} */
        this.encoder = null;
        this.codedWidth = 0;
        this.codedHeight = 0;
        /** @type {'avc' | 'vp9' | 'av1'} */
        this.muxerCodec = 'avc';
        /** @type {VideoDecoderConfig | null} */
        this.latestDecoderConfig = null;

        /** @type {'auto' | 'raw' | 'sr'} */
        this.sourceMode = 'auto';
        this.fps = 60;
        this.bitrate = 8_000_000;
        /** @type {'split' | 'letterbox'} */
        this.resolutionPolicy = 'split';

        this.rafId = 0;
        this.pumpStartMs = 0;
        this.lastSampleMs = 0;
        this.lastFrameTsUs = -1;
        this.frameCount = 0;
        this.forceNextKeyframe = false;

        // 录屏会话状态
        /** @type {'idle' | 'recording' | 'paused'} */
        this.recordingState = 'idle';
        /** @type {Muxer<ArrayBufferTarget> | null} */
        this.recMuxer = null;
        /** @type {ArrayBufferTarget | null} */
        this.recTarget = null;
        this.recWaitingKey = false;
        this.recBaseOffsetUs = 0;
        this.recLastWrittenEndUs = 0;
        this.recChunkCount = 0;
        this.recBytes = 0;

        // 瞬时回放状态
        this.replayActive = false;
        this.replayBuffer = new ReplayBuffer();

        this.reconfiguring = false;
        this.destroyed = false;
    }

    /**
     * 启动普通录屏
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

        this.#applyStreamOptions(options);
        await this.#ensurePipelineRunning();

        this.#initRecordingMuxer();
        this.recordingState = 'recording';
        this.recWaitingKey = true;
        this.forceNextKeyframe = true;
    }

    pauseRecording() {
        if (this.recordingState !== 'recording') return;
        this.recordingState = 'paused';
    }

    resumeRecording() {
        if (this.recordingState !== 'paused') return;
        this.recordingState = 'recording';
        this.recWaitingKey = true;
        this.forceNextKeyframe = true;
    }

    /**
     * 停止录屏并返回封装好的 MP4 Blob（若尚未录到任何有效帧则返回 null）
     * @returns {Promise<VideoCaptureResult | null>}
     */
    async stopRecording() {
        if (this.recordingState === 'idle') return null;

        // 先停止继续往录屏 muxer 写入新帧，但保留 flush 阶段冲出已在队列里的帧
        const wasRecording = this.recordingState === 'recording';
        if (wasRecording && this.encoder && this.encoder.state === 'configured') {
            try {
                await this.encoder.flush();
            } catch {
                // ignore flush error on teardown
            }
        }

        const result = this.#finalizeRecordingMuxer();
        this.recordingState = 'idle';

        if (!this.replayActive) {
            this.#teardownPipeline();
        }
        return result;
    }

    /**
     * 开启后台瞬时回放循环缓冲
     * @param {{
     *   sourceMode?: 'auto' | 'raw' | 'sr',
     *   fps?: number,
     *   bitrateMbps?: number,
     *   replayDurationSec?: number,
     *   replayMaxMemoryMb?: number,
     * }} [options]
     */
    async startReplayBuffer(options = {}) {
        if (this.destroyed) throw new Error('Capture engine has been destroyed.');

        this.replayBuffer.configure({
            maxDurationSec: options.replayDurationSec,
            maxMemoryMb: options.replayMaxMemoryMb,
        });

        if (this.replayActive) return;

        // 仅当当前未在录屏时才覆盖编码参数，避免打断正在进行的录屏
        if (this.recordingState === 'idle') {
            this.#applyStreamOptions(options);
        }

        await this.#ensurePipelineRunning();
        this.replayBuffer.setStreamInfo({
            width: this.codedWidth,
            height: this.codedHeight,
            muxerCodec: this.muxerCodec,
        });
        this.replayActive = true;
        this.forceNextKeyframe = true;
    }

    /**
     * 立即导出当前瞬时回放缓冲为标准 MP4（后台继续缓冲不中断）
     * @returns {Promise<VideoCaptureResult | null>}
     */
    async saveReplay() {
        if (!this.replayActive) return null;

        const snap = this.replayBuffer.snapshot();
        if (!snap || snap.chunks.length === 0) return null;

        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
            target,
            video: {
                codec: snap.muxerCodec,
                width: snap.width,
                height: snap.height,
            },
            fastStart: 'in-memory',
            firstTimestampBehavior: 'offset',
        });

        const baseTs = snap.chunks[0].timestamp;
        for (let i = 0; i < snap.chunks.length; i++) {
            const item = snap.chunks[i];
            const normalizedTs = Math.max(0, item.timestamp - baseTs);
            const encodedChunk = new EncodedVideoChunk({
                type: item.type,
                timestamp: normalizedTs,
                duration: item.duration,
                data: item.data,
            });
            const meta = i === 0 && snap.decoderConfig
                ? { decoderConfig: snap.decoderConfig }
                : undefined;
            muxer.addVideoChunk(encodedChunk, meta);
        }

        muxer.finalize();
        const blob = new Blob([target.buffer], { type: 'video/mp4' });

        return {
            blob,
            mimeType: 'video/mp4',
            ext: 'mp4',
            width: snap.width,
            height: snap.height,
            durationMs: Math.round(snap.durationUs / 1000),
        };
    }

    stopReplayBuffer() {
        if (!this.replayActive) return;
        this.replayActive = false;
        this.replayBuffer.clear();

        if (this.recordingState === 'idle') {
            this.#teardownPipeline();
        }
    }

    /**
     * 响应远端分辨率切换（横竖屏旋转 / 动态切流）
     * @param {number} width
     * @param {number} height
     */
    async handleResolutionChange(width, height) {
        if (this.destroyed || !this.encoder || this.reconfiguring) return;

        const nextW = toEvenDimension(width);
        const nextH = toEvenDimension(height);
        if (nextW === this.codedWidth && nextH === this.codedHeight) return;

        // 录屏采用 letterbox 策略时，保持固定输出尺寸，由 FrameSource 自动居中绘制黑边
        if (this.recordingState !== 'idle' && this.resolutionPolicy === 'letterbox') {
            return;
        }

        this.reconfiguring = true;
        try {
            const prevRecState = this.recordingState;
            const prevReplayActive = this.replayActive;

            // 1. 若正在录屏且为 split 策略，先封存并回调导出旧分段
            if (prevRecState !== 'idle') {
                if (prevRecState === 'recording' && this.encoder.state === 'configured') {
                    try {
                        await this.encoder.flush();
                    } catch {
                        // ignore
                    }
                }
                const segment = this.#finalizeRecordingMuxer();
                this.recordingState = 'idle';
                if (segment) {
                    this.onAutoSegment(segment);
                }
            }

            // 2. 重建新分辨率编码管线
            this.#teardownPipeline();
            this.replayBuffer.clear();

            if (!this.destroyed && (prevRecState !== 'idle' || prevReplayActive)) {
                await this.#ensurePipelineRunning(nextW, nextH);

                if (prevReplayActive) {
                    this.replayBuffer.setStreamInfo({
                        width: this.codedWidth,
                        height: this.codedHeight,
                        muxerCodec: this.muxerCodec,
                    });
                    this.replayActive = true;
                }

                if (prevRecState !== 'idle') {
                    this.#initRecordingMuxer();
                    this.recordingState = prevRecState;
                    this.recWaitingKey = true;
                }

                this.forceNextKeyframe = true;
            }
        } catch (err) {
            this.onError(err instanceof Error ? err : new Error(String(err)));
        } finally {
            this.reconfiguring = false;
        }
    }

    getStats() {
        const replayStats = this.replayBuffer.getStats();
        return {
            recordingState: this.recordingState,
            recordingDurationMs: Math.round(this.recLastWrittenEndUs / 1000),
            recordingBytes: this.recBytes,
            replayActive: this.replayActive,
            replayDurationSec: replayStats.durationSec,
            replayBytes: replayStats.byteLength,
        };
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.recordingState = 'idle';
        this.replayActive = false;
        this.recMuxer = null;
        this.recTarget = null;
        this.replayBuffer.clear();
        this.#teardownPipeline();
    }

    // =========================================================================
    // 内部管线与 Muxer 管理
    // =========================================================================

    /**
     * @param {{
     *   sourceMode?: 'auto' | 'raw' | 'sr',
     *   fps?: number,
     *   bitrateMbps?: number,
     *   resolutionPolicy?: 'split' | 'letterbox',
     * }} [options]
     */
    #applyStreamOptions(options) {
        if (options.sourceMode) this.sourceMode = options.sourceMode;
        if (options.fps) this.fps = Math.max(15, Math.min(120, Number(options.fps) || 60));
        if (options.bitrateMbps) {
            this.bitrate = Math.max(1, Number(options.bitrateMbps) || 8) * 1_000_000;
        }
        if (options.resolutionPolicy) this.resolutionPolicy = options.resolutionPolicy;
    }

    async #ensurePipelineRunning(overrideW, overrideH) {
        if (this.encoder && this.encoder.state === 'configured') {
            return;
        }

        const resolved = this.frameSource.resolve(this.sourceMode);
        if (!resolved) {
            throw new Error('No active video canvas available for capture.');
        }

        const width = toEvenDimension(overrideW ?? resolved.width);
        const height = toEvenDimension(overrideH ?? resolved.height);

        const { config, muxerCodec } = await selectEncoderConfig({
            width,
            height,
            fps: this.fps,
            bitrate: this.bitrate,
        });

        this.codedWidth = width;
        this.codedHeight = height;
        this.muxerCodec = muxerCodec;
        this.latestDecoderConfig = null;

        this.encoder = new VideoEncoder({
            output: (chunk, meta) => this.#handleEncodedChunk(chunk, meta),
            error: (err) => {
                console.error('[CaptureStudio/WebCodecs] Encoder error:', err);
                this.onError(err);
            },
        });
        this.encoder.configure(config);

        this.pumpStartMs = performance.now();
        this.lastSampleMs = 0;
        this.lastFrameTsUs = -1;
        this.frameCount = 0;
        this.forceNextKeyframe = true;

        this.#startFramePump();
    }

    #initRecordingMuxer() {
        this.recTarget = new ArrayBufferTarget();
        this.recMuxer = new Muxer({
            target: this.recTarget,
            video: {
                codec: this.muxerCodec,
                width: this.codedWidth,
                height: this.codedHeight,
            },
            fastStart: 'in-memory',
            firstTimestampBehavior: 'offset',
        });
        this.recBaseOffsetUs = 0;
        this.recLastWrittenEndUs = 0;
        this.recChunkCount = 0;
        this.recBytes = 0;
    }

    /**
     * @returns {VideoCaptureResult | null}
     */
    #finalizeRecordingMuxer() {
        const muxer = this.recMuxer;
        const target = this.recTarget;
        const count = this.recChunkCount;
        const durationUs = this.recLastWrittenEndUs;

        this.recMuxer = null;
        this.recTarget = null;
        this.recWaitingKey = false;
        this.recChunkCount = 0;
        this.recBytes = 0;
        this.recLastWrittenEndUs = 0;

        if (!muxer || !target || count === 0) {
            return null;
        }

        muxer.finalize();
        const blob = new Blob([target.buffer], { type: 'video/mp4' });
        return {
            blob,
            mimeType: 'video/mp4',
            ext: 'mp4',
            width: this.codedWidth,
            height: this.codedHeight,
            durationMs: Math.round(durationUs / 1000),
        };
    }

    /**
     * @param {EncodedVideoChunk} chunk
     * @param {EncodedVideoChunkMetadata} [meta]
     */
    #handleEncodedChunk(chunk, meta) {
        if (meta?.decoderConfig) {
            this.latestDecoderConfig = meta.decoderConfig;
        }

        // 1. 瞬时回放路径
        if (this.replayActive) {
            this.replayBuffer.push(chunk, meta);
        }

        // 2. 录屏写入路径
        if (this.recordingState === 'recording' && this.recMuxer) {
            if (this.recWaitingKey) {
                if (chunk.type !== 'key') return;
                // 对齐到上一已写帧的末尾，确保首次起录与暂停恢复均无时间跳变
                this.recBaseOffsetUs = chunk.timestamp - this.recLastWrittenEndUs;
                this.recWaitingKey = false;
            }

            const normalizedTs = Math.max(this.recLastWrittenEndUs, chunk.timestamp - this.recBaseOffsetUs);
            const duration = chunk.duration ?? Math.round(1_000_000 / this.fps);

            const chunkMeta = this.recChunkCount === 0 && this.latestDecoderConfig
                ? { decoderConfig: this.latestDecoderConfig }
                : meta;

            this.recMuxer.addVideoChunk(chunk, chunkMeta, normalizedTs);
            this.recLastWrittenEndUs = normalizedTs + duration;
            this.recChunkCount++;
            this.recBytes += chunk.byteLength;
        }
    }

    #startFramePump() {
        if (this.rafId) return;

        const minIntervalMs = 1000 / this.fps;
        const keyframeEveryFrames = Math.max(15, Math.round(this.fps * KEYFRAME_INTERVAL_SEC));

        const tick = (now) => {
            if (!this.encoder || this.encoder.state !== 'configured' || this.destroyed) {
                this.rafId = 0;
                return;
            }

            this.rafId = requestAnimationFrame(tick);

            // 帧率节流 + 编码队列背压保护（防止低端设备内存堆积）
            if (this.lastSampleMs > 0 && now - this.lastSampleMs < minIntervalMs * 0.9) {
                return;
            }
            if (this.encoder.encodeQueueSize > MAX_ENCODE_QUEUE_SIZE) {
                return;
            }

            // 仅在暂停且未开启回放时跳过抓取，省电省算力
            if (this.recordingState === 'paused' && !this.replayActive) {
                return;
            }

            this.lastSampleMs = now;
            let timestampUs = Math.max(0, Math.round((now - this.pumpStartMs) * 1000));
            if (timestampUs <= this.lastFrameTsUs) {
                timestampUs = this.lastFrameTsUs + 1;
            }
            this.lastFrameTsUs = timestampUs;

            const frame = this.frameSource.grabVideoFrame({
                sourceMode: this.sourceMode,
                timestampUs,
                durationUs: Math.round(1_000_000 / this.fps),
                targetWidth: this.codedWidth,
                targetHeight: this.codedHeight,
            });
            if (!frame) return;

            const keyFrame = this.forceNextKeyframe || this.frameCount % keyframeEveryFrames === 0;
            this.forceNextKeyframe = false;
            this.frameCount++;

            try {
                this.encoder.encode(frame, { keyFrame });
            } catch (err) {
                console.error('[CaptureStudio/WebCodecs] encode() failed:', err);
            } finally {
                frame.close();
            }
        };

        this.rafId = requestAnimationFrame(tick);
    }

    #teardownPipeline() {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }
        if (this.encoder) {
            try {
                if (this.encoder.state !== 'closed') {
                    this.encoder.close();
                }
            } catch {
                // ignore
            }
            this.encoder = null;
        }
        this.latestDecoderConfig = null;
    }
}