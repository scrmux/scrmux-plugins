// plugins/snippets/index.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import manifest from './manifest.json';
import styles from './style.css?raw';
import { createTranslator } from './i18n.js';
import { SnippetsStore } from './store.js';
import { TextSender } from './sender.js';
import { SnippetsPanel } from './panel.js';

function syncSenderOptions(sender, storage) {
    sender.updateOptions({
        chunkSize: Number(storage.get('chunkSize', 64)),
        chunkDelayMs: Number(storage.get('chunkDelayMs', 15)),
        pasteEnterDelayMs: Number(storage.get('pasteEnterDelayMs', 120)),
    });
}

export default definePlugin({
    id: manifest.id,
    permissions: [PERMISSIONS.UI, PERMISSIONS.INPUT, PERMISSIONS.CLIPBOARD],

    setup(ctx) {
        const t = createTranslator(ctx.i18n);

        ctx.ui.injectStyle(styles);
        const overlay = ctx.ui.createOverlay('scrmux-sn-overlay');

        const store = new SnippetsStore(ctx.storage);
        const sender = new TextSender({
            net: ctx.net,
            session: ctx.session,
            signal: ctx.signal,
        });
        syncSenderOptions(sender, ctx.storage);

        const panel = new SnippetsPanel({
            overlay,
            signal: ctx.signal,
            t,
            store,
            canUseClipboard: () => sender.canUseClipboard(),
            onSend: async ({ content, mode, appendEnter, sensitive }) => {
                const res = await sender.send(content, { mode, appendEnter });
                if (!res.ok) {
                    if (res.reason === 'empty') {
                        ctx.ui.toast(t('toast_empty_content'), 1800);
                    } else if (res.reason === 'not_streaming') {
                        ctx.ui.toast(t('toast_not_streaming'), 2000);
                    } else if (res.reason === 'clipboard_unsupported') {
                        ctx.ui.toast(t('toast_clipboard_unsupported'), 2800);
                    } else if (res.reason === 'error') {
                        ctx.ui.toast(t('toast_send_error', { error: res.error || 'unknown' }), 2600);
                    }
                    return;
                }

                if (res.channel) {
                    store.recordHistory({
                        content,
                        channel: res.channel,
                        direction: 'out',
                        sensitive,
                    });
                }

                if (res.nonAsciiWarn) {
                    ctx.ui.toast(t('toast_non_ascii_warn'), 2800);
                } else if (res.channel === 'clipboard') {
                    ctx.ui.toast(t('toast_sent_clipboard'), 1600);
                } else {
                    ctx.ui.toast(t('toast_sent_text'), 1500);
                }
            },
            onPullClipboard: () => {
                if (!sender.isStreaming()) {
                    ctx.ui.toast(t('toast_not_streaming'), 2000);
                    return;
                }
                if (sender.pullClipboard()) {
                    ctx.ui.toast(t('toast_pull_requested'), 1600);
                } else {
                    ctx.ui.toast(t('toast_clipboard_unsupported'), 2400);
                }
            },
            onExport: () => {
                const blob = new Blob([store.exportJson()], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `scrmux-snippets-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
            onImportFile: async (file) => {
                try {
                    const text = await file.text();
                    const count = store.importJson(text);
                    ctx.ui.toast(t('toast_import_ok', { count }), 2200);
                } catch (err) {
                    ctx.ui.toast(t('toast_import_fail', { error: err?.message || String(err) }), 2800);
                }
            },
            onEmptyWarn: () => ctx.ui.toast(t('toast_empty_content'), 1800),
            onSavedToast: () => ctx.ui.toast(t('toast_saved'), 1600),
        });

        const btn = ctx.ui.addButton({
            id: 'snippetsBtn',
            title: t('tooltip_idle'),
            onClick: () => {
                btn.blur();
                panel.toggle();
            },
        });

        const unsubStore = store.subscribe(() => {
            if (panel.visible) {
                panel.render();
            }
        });

        // 宿主开启了 plugin_clipboard_broadcast 时接收远端剪贴板回包
        if (typeof ctx.net.onClipboard === 'function') {
            ctx.net.onClipboard((text) => {
                if (!text) return;
                store.recordHistory({
                    content: text,
                    channel: 'clipboard',
                    direction: 'in',
                    sensitive: false,
                });
                ctx.ui.toast(t('toast_clipboard_received'), 1800);
            });
        }

        // 商店设置弹窗更新参数或跨标签页同步时热刷新
        ctx.storage.onChange(() => {
            if (store.suppressSelfEvent) return;
            syncSenderOptions(sender, ctx.storage);
            store.reload();
        });

        // 会话状态变化时刷新“拉取剪贴板”按钮可用性
        ctx.session.onStateChange(() => {
            if (panel.visible) {
                panel.syncCapabilities();
            }
        });

        ctx.onCleanup(() => {
            unsubStore();
            sender.destroy();
        });
    },
});