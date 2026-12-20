// plugins/keep-awake/index.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import manifest from './manifest.json';
import styles from './style.css?raw';
import { KeepAwakeEngine } from './engine.js';
import { KeepAwakePanel, formatDuration } from './panel.js';
import { createTranslator } from './i18n.js';

/**
 * @param {any} raw
 * @returns {'mouse' | 'key' | 'none'}
 */
function parseRemoteMode(raw) {
    return raw === 'key' || raw === 'none' ? raw : 'mouse';
}

function readConfig(storage) {
    return {
        enableWakeLock: Boolean(storage.get('enableWakeLock', true)),
        remoteMode: parseRemoteMode(storage.get('remoteMode', 'mouse')),
        intervalSec: Number(storage.get('intervalSec', 45)),
        durationMin: Number(storage.get('defaultDurationMin', 60)),
        smartIdle: Boolean(storage.get('smartIdle', true)),
        keyCode: Number(storage.get('keyCode', 16)),
        stopOnDisconnect: Boolean(storage.get('stopOnDisconnect', true)),
        autoStart: Boolean(storage.get('autoStart', false)),
    };
}

export default definePlugin({
    id: manifest.id,
    
    permissions: [PERMISSIONS.UI, PERMISSIONS.INPUT],

    setup(ctx) {
        const t = createTranslator(ctx.i18n);

        ctx.ui.injectStyle(styles);
        const overlay = ctx.ui.createOverlay('scrmux-ka-overlay');

        const engine = new KeepAwakeEngine({
            net: ctx.net,
            session: ctx.session,
            signal: ctx.signal,
            onAutoStop(reason) {
                if (reason === 'expired') {
                    ctx.ui.toast(t('toast_expired'), 2600);
                } else if (reason === 'disconnected') {
                    ctx.ui.toast(t('toast_disconnected'), 2400);
                }
            },
        });

        const initial = readConfig(ctx.storage);
        engine.updateConfig(initial);

        const panel = new KeepAwakePanel({
            overlay,
            signal: ctx.signal,
            t,
            onToggle: async () => {
                const willStart = !engine.active;
                await engine.toggle();
                ctx.ui.toast(willStart ? t('toast_started') : t('toast_stopped'), 1800);
            },
            onConfigChange: (patch) => {
                engine.updateConfig(patch);
                if ('enableWakeLock' in patch) ctx.storage.set('enableWakeLock', engine.config.enableWakeLock);
                if ('remoteMode' in patch) ctx.storage.set('remoteMode', engine.config.remoteMode);
                if ('intervalSec' in patch) ctx.storage.set('intervalSec', engine.config.intervalSec);
                if ('durationMin' in patch) ctx.storage.set('defaultDurationMin', engine.config.durationMin);
            },
            onTestPulse: () => {
                const ok = engine.triggerPulseNow();
                ctx.ui.toast(ok ? t('toast_pulse_sent') : t('toast_pulse_unavailable'), 1800);
            },
        });

        const btn = ctx.ui.addButton({
            id: 'keepAwakeBtn',
            title: t('tooltip_idle'),
            onClick: () => {
                btn.blur();
                panel.toggle();
            },
        });

        const unsubEngine = engine.subscribe((snap) => {
            panel.render(snap);
            btn.classList.toggle('is-active', snap.active);
            btn.title = snap.active
                ? t('tooltip_running', { time: formatDuration(snap.remainingMs, t) })
                : t('tooltip_idle');
        });

        ctx.storage.onChange(() => {
            engine.updateConfig(readConfig(ctx.storage));
        });

        if (initial.autoStart) {
            ctx.session.onStateChange(({ state }) => {
                if ((state === 'streaming' || state === 'connected') && !engine.active) {
                    engine.start();
                }
            });
        }

        ctx.onCleanup(() => {
            unsubEngine();
            engine.destroy();
        });
    },
});