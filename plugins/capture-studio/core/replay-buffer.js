// plugins/capture-studio/core/replay-buffer.js

/**
 * @typedef {Object} StoredChunk
 * @property {Uint8Array} data
 * @property {'key' | 'delta'} type
 * @property {number} timestamp 微秒
 * @property {number} duration 微秒
 */

/**
 * @typedef {Object} ReplaySnapshot
 * @property {number} width
 * @property {number} height
 * @property {'avc' | 'vp9' | 'av1'} muxerCodec
 * @property {VideoDecoderConfig | null} decoderConfig
 * @property {StoredChunk[]} chunks
 * @property {number} durationUs
 * @property {number} byteLength
 */

/**
 * 压缩视频帧环形缓冲队列（专用于瞬时回放）：
 * - 只缓存编码后的字节切片，内存占用低
 * - 按关键帧（GOP）边界淘汰过期片段，保证导出随时可播
 * - 内置字节数硬上限，防止高码率场景 OOM
 */
export class ReplayBuffer {
    /**
     * @param {{ maxDurationSec?: number, maxMemoryMb?: number }} [options]
     */
    constructor(options = {}) {
        this.maxDurationUs = Math.max(5, Number(options.maxDurationSec) || 30) * 1_000_000;
        this.maxBytes = Math.max(8, Number(options.maxMemoryMb) || 64) * 1024 * 1024;

        /** @type {StoredChunk[]} */
        this.chunks = [];
        this.totalBytes = 0;

        this.width = 0;
        this.height = 0;
        /** @type {'avc' | 'vp9' | 'av1'} */
        this.muxerCodec = 'avc';
        /** @type {VideoDecoderConfig | null} */
        this.decoderConfig = null;
    }

    /**
     * 更新缓冲窗口与内存上限
     * @param {{ maxDurationSec?: number, maxMemoryMb?: number }} options
     */
    configure(options = {}) {
        if (options.maxDurationSec !== undefined) {
            this.maxDurationUs = Math.max(5, Number(options.maxDurationSec) || 30) * 1_000_000;
        }
        if (options.maxMemoryMb !== undefined) {
            this.maxBytes = Math.max(8, Number(options.maxMemoryMb) || 64) * 1024 * 1024;
        }
        this.#prune();
    }

    /**
     * 记录当前视频流参数（分辨率或编码器重建时调用）
     * @param {{ width: number, height: number, muxerCodec: 'avc' | 'vp9' | 'av1' }} info
     */
    setStreamInfo({ width, height, muxerCodec }) {
        const changed =
            this.width !== width ||
            this.height !== height ||
            this.muxerCodec !== muxerCodec;
        if (changed) {
            this.clear();
        }
        this.width = width;
        this.height = height;
        this.muxerCodec = muxerCodec;
    }

    /**
     * 写入一个编码完成的数据块
     * @param {EncodedVideoChunk} chunk
     * @param {EncodedVideoChunkMetadata} [meta]
     */
    push(chunk, meta) {
        if (meta?.decoderConfig) {
            this.decoderConfig = meta.decoderConfig;
        }

        // 尚未收到首个关键帧前丢弃孤立的 delta 帧
        if (this.chunks.length === 0 && chunk.type !== 'key') {
            return;
        }

        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);

        this.chunks.push({
            data,
            type: chunk.type,
            timestamp: chunk.timestamp,
            duration: chunk.duration ?? 0,
        });
        this.totalBytes += data.byteLength;

        this.#prune();
    }

    /**
     * 按 GOP 关键帧边界裁剪超出时长窗口或内存上限的旧切片
     */
    #prune() {
        if (this.chunks.length <= 1) return;

        const latestTs = this.chunks[this.chunks.length - 1].timestamp;
        const cutoffTs = latestTs - this.maxDurationUs;

        // 1. 按时间窗口淘汰：找到最后一个 <= cutoffTs 的关键帧，丢弃其之前的所有数据
        let dropBeforeIndex = 0;
        for (let i = 1; i < this.chunks.length; i++) {
            const c = this.chunks[i];
            if (c.type === 'key' && c.timestamp <= cutoffTs) {
                dropBeforeIndex = i;
            }
            if (c.timestamp > cutoffTs) {
                break;
            }
        }
        if (dropBeforeIndex > 0) {
            this.#dropPrefix(dropBeforeIndex);
        }

        // 2. 按内存硬上限淘汰：逐个 GOP 从头部释放，至少保留最新一个完整 GOP
        while (this.totalBytes > this.maxBytes) {
            let nextKeyIdx = -1;
            for (let i = 1; i < this.chunks.length; i++) {
                if (this.chunks[i].type === 'key') {
                    nextKeyIdx = i;
                    break;
                }
            }
            if (nextKeyIdx === -1) {
                break;
            }
            this.#dropPrefix(nextKeyIdx);
        }
    }

    /**
     * @param {number} count
     */
    #dropPrefix(count) {
        const removed = this.chunks.splice(0, count);
        for (const item of removed) {
            this.totalBytes -= item.data.byteLength;
        }
        if (this.totalBytes < 0) this.totalBytes = 0;
    }

    /**
     * 拍取当前缓冲的只读快照（不中断后台继续写入）
     * @returns {ReplaySnapshot | null}
     */
    snapshot() {
        if (this.chunks.length === 0 || !this.width || !this.height) {
            return null;
        }

        const firstKeyIdx = this.chunks.findIndex((c) => c.type === 'key');
        if (firstKeyIdx === -1) return null;

        const sliced = this.chunks.slice(firstKeyIdx);
        if (sliced.length === 0) return null;

        const firstTs = sliced[0].timestamp;
        const last = sliced[sliced.length - 1];
        const durationUs = Math.max(0, last.timestamp - firstTs + (last.duration || 0));

        let byteLength = 0;
        for (const c of sliced) byteLength += c.data.byteLength;

        return {
            width: this.width,
            height: this.height,
            muxerCodec: this.muxerCodec,
            decoderConfig: this.decoderConfig,
            chunks: sliced,
            durationUs,
            byteLength,
        };
    }

    /**
     * @returns {{ durationSec: number, byteLength: number, chunkCount: number }}
     */
    getStats() {
        if (this.chunks.length === 0) {
            return { durationSec: 0, byteLength: 0, chunkCount: 0 };
        }
        const firstTs = this.chunks[0].timestamp;
        const last = this.chunks[this.chunks.length - 1];
        const durationUs = Math.max(0, last.timestamp - firstTs + (last.duration || 0));
        return {
            durationSec: durationUs / 1_000_000,
            byteLength: this.totalBytes,
            chunkCount: this.chunks.length,
        };
    }

    clear() {
        this.chunks = [];
        this.totalBytes = 0;
        this.decoderConfig = null;
    }
}