// plugins/keep-awake/i18n.js

/**
 * @typedef {'en' | 'zh' | 'ja'} PluginLang
 * @typedef {(key: string, params?: Record<string, string | number>) => string} TranslateFn
 */

/** @type {Record<string, Record<PluginLang, string>>} */
const DICTIONARY = {
    title: {
        en: 'Keep Awake & Anti-AFK',
        zh: '防休眠 & 保活',
        ja: 'スリープ防止 & AFK対策',
    },
    close: {
        en: 'Close',
        zh: '关闭',
        ja: '閉じる',
    },
    status_standby: {
        en: 'Standby',
        zh: '待机中',
        ja: '待機中',
    },
    status_running_unlimited: {
        en: 'Active · Unlimited',
        zh: '运行中 · 不限时',
        ja: '動作中・無制限',
    },
    status_remaining: {
        en: 'Auto-stop in',
        zh: '剩余自动关闭',
        ja: '自動停止まで',
    },
    unlimited: {
        en: 'Unlimited',
        zh: '不限时',
        ja: '無制限',
    },
    btn_start: {
        en: 'Start',
        zh: '开启保活',
        ja: '開始',
    },
    btn_stop: {
        en: 'Stop',
        zh: '停止保活',
        ja: '停止',
    },
    wake_active: {
        en: 'Screen: Locked',
        zh: '本机常亮: 已锁定',
        ja: '画面常時点灯: ロック中',
    },
    wake_suspended: {
        en: 'Screen: Suspended',
        zh: '本机常亮: 后台暂挂',
        ja: '画面常時点灯: 一時停止',
    },
    wake_unsupported: {
        en: 'Screen: HTTPS / Unsupported',
        zh: '本机常亮: 需 HTTPS/不支持',
        ja: '画面常時点灯: 非対応/要HTTPS',
    },
    wake_error: {
        en: 'Screen: Failed',
        zh: '本机常亮: 申请失败',
        ja: '画面常時点灯: 失敗',
    },
    wake_standby: {
        en: 'Screen: Standby',
        zh: '本机常亮: 待机',
        ja: '画面常時点灯: 待機中',
    },
    wake_off: {
        en: 'Screen: Off',
        zh: '本机常亮: 已关闭',
        ja: '画面常時点灯: オフ',
    },
    pulse_off: {
        en: 'Remote: Off',
        zh: '远端保活: 已关闭',
        ja: 'リモート維持: オフ',
    },
    pulse_active: {
        en: 'Remote: {count} sent',
        zh: '远端保活: {count}次',
        ja: 'リモート維持: {count}回',
    },
    pulse_active_next: {
        en: 'Remote: {count} · next {sec}s',
        zh: '远端保活: {count}次 · {sec}s后',
        ja: 'リモート維持: {count}回・次{sec}秒',
    },
    pulse_standby: {
        en: 'Remote: Standby ({sec}s)',
        zh: '远端保活: 待机 ({sec}s)',
        ja: 'リモート維持: 待機 ({sec}秒)',
    },
    label_wake_lock: {
        en: 'Keep Local Screen On (Wake Lock)',
        zh: '本机屏幕常亮 (Wake Lock)',
        ja: '端末画面を常時点灯 (Wake Lock)',
    },
    label_remote_mode: {
        en: 'Remote Anti-AFK Method',
        zh: '远端防休眠方式',
        ja: 'リモートAFK対策',
    },
    btn_test: {
        en: 'Test now',
        zh: '立即测试',
        ja: 'テスト送信',
    },
    mode_mouse: {
        en: 'Mouse 1px',
        zh: '鼠标 1px',
        ja: 'マウス 1px',
    },
    mode_key: {
        en: 'Key Pulse',
        zh: '按键脉冲',
        ja: 'キー送信',
    },
    mode_none: {
        en: 'Off',
        zh: '关闭',
        ja: 'オフ',
    },
    label_duration: {
        en: 'Auto-Stop Countdown',
        zh: '倒计时自动关闭',
        ja: '自動停止タイマー',
    },
    label_duration_min: {
        en: 'Min',
        zh: '时长(分)',
        ja: '時間(分)',
    },
    label_interval_sec: {
        en: 'Int(s)',
        zh: '间隔(秒)',
        ja: '間隔(秒)',
    },
    toast_expired: {
        en: 'Keep-awake countdown finished and stopped automatically.',
        zh: '保活倒计时结束，已自动关闭',
        ja: 'タイマー終了によりスリープ防止を自動停止しました。',
    },
    toast_disconnected: {
        en: 'Stream disconnected; keep-awake stopped.',
        zh: '串流已断开，防休眠保活已停止',
        ja: '配信が切断されたためスリープ防止を停止しました。',
    },
    toast_started: {
        en: 'Keep-awake started.',
        zh: '防休眠保活已开启',
        ja: 'スリープ防止を開始しました。',
    },
    toast_stopped: {
        en: 'Keep-awake stopped.',
        zh: '防休眠保活已停止',
        ja: 'スリープ防止を停止しました。',
    },
    toast_pulse_sent: {
        en: 'Sent a keep-alive pulse.',
        zh: '已发送一次保活微移/脉冲',
        ja: '維持パルスを送信しました。',
    },
    toast_pulse_unavailable: {
        en: 'Stream is not active or remote anti-AFK is disabled.',
        zh: '当前未处于串流状态或已关闭远端保活',
        ja: '配信中ではないか、リモート維持が無効です。',
    },
    tooltip_running: {
        en: 'Keep Awake active ({time})',
        zh: '防休眠保活运行中 ({time})',
        ja: 'スリープ防止動作中 ({time})',
    },
    tooltip_idle: {
        en: 'Keep Awake & Anti-AFK',
        zh: '防休眠 & 保活',
        ja: 'スリープ防止 & AFK対策',
    },
};

/**
 * 将宿主返回的语言码归一化为插件内部语言键
 * @param {string | undefined | null} rawLang
 * @returns {PluginLang}
 */
export function normalizeLang(rawLang) {
    const code = String(rawLang || '').trim().toLowerCase();
    if (code.startsWith('zh') || code === 'cn') return 'zh';
    if (code.startsWith('ja') || code === 'jp') return 'ja';
    return 'en';
}

/**
 * 基于 ctx.i18n 创建插件专属翻译器（每次调用动态读取最新语言）
 * @param {{ getLang?: () => string } | null | undefined} hostI18n
 * @returns {TranslateFn}
 */
export function createTranslator(hostI18n) {
    return (key, params) => {
        const rawLang =
            typeof hostI18n?.getLang === 'function'
                ? hostI18n.getLang()
                : (typeof navigator !== 'undefined' ? navigator.language : 'en');
        const lang = normalizeLang(rawLang);

        const entry = DICTIONARY[key];
        let text = entry ? (entry[lang] ?? entry.en) : key;

        if (params && typeof params === 'object') {
            text = text.replace(/\{(\w+)\}/g, (_, name) =>
                Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
            );
        }
        return text;
    };
}