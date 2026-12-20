// plugins/capture-studio/index.js
import styleCss from './style.css';
import templateHtml from './template.html?raw';
import { FrameSource } from './core/frame-source.js';
import {
    buildCaptureFilename,
    canCopyImageToClipboard,
    copyImageBlob,
    downloadBlob,
    takeScreenshot,
} from './core/screenshot.js';
import { WebCodecsEngine } from './core/engines/webcodecs.js';
import { MediaRecorderEngine } from './core/engines/mediarecorder.js';
import { RegionSelector } from './ui/region-selector.js';
import { PreviewToast } from './ui/preview-toast.js';
import { CapturePopover } from './ui/capture-popover.js';

const ICON_PATH =
    'M4 4h3l2-2h6l2 2h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm8 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z';

/**
 * 一次性解析 template.html?raw，返回按 ID 克隆模板的工厂函数
 * @param {string} rawHtml
 * @returns {(templateId: string) => DocumentFragment}
 */
function createTemplateCloner(rawHtml) {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    /** @type {Map<string, HTMLTemplateElement>} */
    const map = new Map();
    doc.querySelectorAll('template[id]').forEach((el) => {
        if (el instanceof HTMLTemplateElement) {
            map.set(el.id, el);
        }
    });

    return (templateId) => {
        const tpl = map.get(templateId);
        if (!tpl) {
            throw new Error(`[capture-studio] Missing template "${templateId}".`);
        }
        return /** @type {DocumentFragment} */ (tpl.content.cloneNode(true));
    };
}

/**
 * 读取并规范化插件配置项
 * @param {any} storage
 */
function readSettings(storage) {
    const rawSource = storage.get('sourceMode', 'auto');
    /** @type {'auto' | 'raw' | 'sr'} */
    const sourceMode = rawSource === 'raw' || rawSource === 'sr' ? rawSource : 'auto';

    const rawFmt = storage.get('screenshotFormat', 'png');
    /** @type {'png' | 'webp'} */
    const screenshotFormat = rawFmt === 'webp' ? 'webp' : 'png';

    const rawAction = storage.get('screenshotAction', 'preview');
    /** @type {'preview' | 'download' | 'copy'} */
    const screenshotAction =
        rawAction === 'download' || rawAction === 'copy' ? rawAction : 'preview';

    const rawPolicy = storage.get('onResolutionChange', 'split');
    /** @type {'split' | 'letterbox'} */
    const resolutionPolicy = rawPolicy === 'letterbox' ? 'letterbox' : 'split';

    return {
        sourceMode,
        screenshotFormat,
        screenshotAction,
        videoFps: Number(storage.get('videoFps', 60)) || 60,
        videoBitrateMbps: Number(storage.get('videoBitrateMbps', 8)) || 8,
        replayDurationSec: Number(storage.get('replayDurationSec', 30)) || 30,
        replayMaxMemoryMb: Number(storage.get('replayMaxMemoryMb', 64)) || 64,
        resolutionPolicy,
    };
}

export default {
    id: 'scrmux.community.capture-studio',
    name: 'Capture Studio',
    version: '1.0.0',
    sdkVersion: '1.0.1',
    author: 'scrmux',
    description: 'UI-free full/region screenshot, WebCodecs MP4 screen recording, and instant replay buffer.',
    iconPath: ICON_PATH,
    permissions: ['screen', 'ui'],
    toolbarButtons: [
        {
            id: 'captureStudioBtn',
            title: 'Capture Studio',
            iconPath: ICON_PATH,
        },
    ],

    /** @param {any} ctx */
    setup(ctx) {
        ctx.ui.injectStyle(styleCss);

        const cloneTemplate = createTemplateCloner(templateHtml);
        const overlay = ctx.ui.createOverlay('scrmux-cap-overlay');
        const frameSource = new FrameSource(ctx.screen);

        const getDeviceLabel = () =>
            ctx.session.getConfigValue('device_id') ||
            ctx.session.getCurrentDeviceUUID() ||
            'remote';

        /** @param {string} msg */
        const notify = (msg) => ctx.ui.toast(msg, 2400);

        const previewToast = new PreviewToast({
            overlay,
            cloneTemplate,
            onNotify: notify,
        });

        const regionSelector = new RegionSelector({
            overlay,
            frameSource,
            cloneTemplate,
            signal: ctx.signal,
        });

        /** @type {WebCodecsEngine | MediaRecorderEngine} */
        const engine = WebCodecsEngine.isSupported()
            ? new WebCodecsEngine({
                frameSource,
                onAutoSegment: (segment) => {
                    const filename = buildCaptureFilename(getDeviceLabel(), 'rec', segment.ext);
                    downloadBlob(segment.blob, filename);
                    notify('Resolution changed: saved previous segment and continued recording');
                },
                onError: (err) => {
                    notify(`Capture error: ${err.message}`);
                    syncUi();
                },
            })
            : new MediaRecorderEngine({
                frameSource,
                onAutoSegment: (segment) => {
                    const filename = buildCaptureFilename(getDeviceLabel(), 'rec', segment.ext);
                    downloadBlob(segment.blob, filename);
                    notify('Resolution changed: saved previous segment and continued recording');
                },
                onError: (err) => {
                    notify(`Capture error: ${err.message}`);
                    syncUi();
                },
            });

        /** @type {ReturnType<typeof setInterval> | null} */
        let statsTimer = null;
        let busyAction = false;

        /** @type {CapturePopover | null} */
        let popover = null;

        const syncUi = () => {
            const stats = engine.getStats();
            popover?.updateState(stats);

            const needTick = stats.recordingState !== 'idle' || stats.replayActive;
            if (needTick && statsTimer === null) {
                statsTimer = setInterval(() => {
                    popover?.updateState(engine.getStats());
                }, 250);
            } else if (!needTick && statsTimer !== null) {
                clearInterval(statsTimer);
                statsTimer = null;
            }
        };

        /**
         * 执行截图并根据用户偏好触发预览 / 自动下载 / 自动复制
         * @param {import('./ui/region-selector.js').CropRect | null} [cropRect]
         */
        const runScreenshot = async (cropRect = null) => {
            const cfg = readSettings(ctx.storage);
            try {
                const shot = await takeScreenshot({
                    frameSource,
                    sourceMode: cfg.sourceMode,
                    format: cfg.screenshotFormat,
                    cropRect,
                    deviceLabel: getDeviceLabel(),
                });

                if (cfg.screenshotAction === 'download') {
                    downloadBlob(shot.blob, shot.filename);
                    notify(`Saved ${shot.filename}`);
                } else if (cfg.screenshotAction === 'copy' && canCopyImageToClipboard()) {
                    await copyImageBlob(shot.blob);
                    notify(`Copied screenshot (${shot.width} × ${shot.height})`);
                } else {
                    previewToast.show({
                        kind: 'image',
                        title: cropRect ? 'Region Screenshot' : 'Screenshot Captured',
                        blob: shot.blob,
                        filename: shot.filename,
                        width: shot.width,
                        height: shot.height,
                    });
                }
                return shot;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                notify(`Screenshot failed: ${msg}`);
                return null;
            }
        };

        const runRegionScreenshot = async () => {
            const cfg = readSettings(ctx.storage);
            const cropRect = await regionSelector.select(cfg.sourceMode);
            if (!cropRect) return;
            await runScreenshot(cropRect);
        };

        const startRecording = async () => {
            if (busyAction) return;
            busyAction = true;
            try {
                const cfg = readSettings(ctx.storage);
                await engine.startRecording({
                    sourceMode: cfg.sourceMode,
                    fps: cfg.videoFps,
                    bitrateMbps: cfg.videoBitrateMbps,
                    resolutionPolicy: cfg.resolutionPolicy,
                });
                notify('Recording started');
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                notify(`Failed to start recording: ${msg}`);
            } finally {
                busyAction = false;
                syncUi();
            }
        };

        const togglePauseRecording = () => {
            const { recordingState } = engine.getStats();
            if (recordingState === 'recording') {
                engine.pauseRecording();
            } else if (recordingState === 'paused') {
                engine.resumeRecording();
            }
            syncUi();
        };

        const stopRecording = async () => {
            if (busyAction) return;
            busyAction = true;
            try {
                const result = await engine.stopRecording();
                if (!result) {
                    notify('Recording stopped (no frames captured)');
                    return;
                }
                const filename = buildCaptureFilename(getDeviceLabel(), 'rec', result.ext);
                downloadBlob(result.blob, filename);
                previewToast.show({
                    kind: 'video',
                    title: 'Recording Saved',
                    blob: result.blob,
                    filename,
                    width: result.width,
                    height: result.height,
                    durationMs: result.durationMs,
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                notify(`Failed to save recording: ${msg}`);
            } finally {
                busyAction = false;
                syncUi();
            }
        };

        const toggleReplay = async () => {
            if (busyAction) return;
            if (!(engine instanceof WebCodecsEngine)) {
                notify('Instant Replay requires WebCodecs over HTTPS');
                return;
            }

            busyAction = true;
            try {
                if (engine.getStats().replayActive) {
                    engine.stopReplayBuffer();
                    notify('Instant Replay buffer disabled');
                } else {
                    const cfg = readSettings(ctx.storage);
                    await engine.startReplayBuffer({
                        sourceMode: cfg.sourceMode,
                        fps: cfg.videoFps,
                        bitrateMbps: cfg.videoBitrateMbps,
                        replayDurationSec: cfg.replayDurationSec,
                        replayMaxMemoryMb: cfg.replayMaxMemoryMb,
                    });
                    notify(`Instant Replay enabled (${cfg.replayDurationSec}s buffer)`);
                }
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                notify(`Instant Replay failed: ${msg}`);
            } finally {
                busyAction = false;
                syncUi();
            }
        };

        const saveReplay = async () => {
            if (busyAction) return null;
            busyAction = true;
            try {
                const result = await engine.saveReplay();
                if (!result) {
                    notify('Replay buffer is still empty');
                    return null;
                }
                const filename = buildCaptureFilename(getDeviceLabel(), 'replay', result.ext);
                downloadBlob(result.blob, filename);
                previewToast.show({
                    kind: 'video',
                    title: 'Instant Replay Saved',
                    blob: result.blob,
                    filename,
                    width: result.width,
                    height: result.height,
                    durationMs: result.durationMs,
                });
                return result;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                notify(`Failed to export replay: ${msg}`);
                return null;
            } finally {
                busyAction = false;
                syncUi();
            }
        };

        const toolbarBtn = /** @type {HTMLButtonElement} */ (ctx.ui.addButton({
            id: 'captureStudioBtn',
            title: 'Capture Studio',
            iconPath: ICON_PATH,
            onClick: () => popover?.toggle(),
        }));

        popover = new CapturePopover({
            overlay,
            anchorButton: toolbarBtn,
            cloneTemplate,
            engineName: engine.name,
            supportsReplay: engine.supportsInstantReplay,
            signal: ctx.signal,
            actions: {
                onShotFull: () => { void runScreenshot(null); },
                onShotRegion: () => { void runRegionScreenshot(); },
                onRecStart: () => { void startRecording(); },
                onRecPauseToggle: togglePauseRecording,
                onRecStop: () => { void stopRecording(); },
                onReplayToggle: () => { void toggleReplay(); },
                onReplaySave: () => { void saveReplay(); },
            },
        });

        // 响应远端分辨率变化（横竖屏旋转 / 码流切换）
        if (typeof ctx.screen.onResolutionChange === 'function') {
            ctx.screen.onResolutionChange(
                /** @param {{ width: number, height: number }} res */
                ({ width, height }) => {
                    void engine.handleResolutionChange(width, height);
                },
                { immediate: false }
            );
        }

        // 工具栏拖动或吸附时同步更新浮层锚点位置
        for (const evt of ['move', 'snap', 'resize', 'orientationchange']) {
            ctx.ui.toolbar.on(evt, () => popover?.reposition());
        }

        // 配置变更时，热更新已开启的瞬时回放窗口与内存上限
        ctx.storage.onChange(() => {
            if (engine instanceof WebCodecsEngine && engine.getStats().replayActive) {
                const cfg = readSettings(ctx.storage);
                void engine.startReplayBuffer({
                    replayDurationSec: cfg.replayDurationSec,
                    replayMaxMemoryMb: cfg.replayMaxMemoryMb,
                });
            }
        });

        // 对外暴露跨插件服务（方便宏按键栏等插件一键调用）
        ctx.services.register('capture:screenshot', (opts = {}) => runScreenshot(opts?.cropRect ?? null));
        ctx.services.register('capture:saveReplay', () => saveReplay());

        syncUi();

        ctx.onCleanup(() => {
            if (statsTimer !== null) {
                clearInterval(statsTimer);
                statsTimer = null;
            }
            popover?.destroy();
            regionSelector.destroy();
            previewToast.destroy();
            engine.destroy();
            frameSource.dispose();
        });
    },
};