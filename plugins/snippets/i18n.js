// plugins/snippets/i18n.js

/**
 * @typedef {'en' | 'zh' | 'ja'} PluginLang
 * @typedef {(key: string, params?: Record<string, string | number>) => string} TranslateFn
 */

/** @type {Record<string, Record<PluginLang, string>>} */
const DICTIONARY = {
    title: {
        en: 'Snippets & Clipboard',
        zh: '快捷片段 & 剪贴板',
        ja: 'スニペット & クリップボード',
    },
    close: {
        en: 'Close',
        zh: '关闭',
        ja: '閉じる',
    },
    quick_placeholder: {
        en: 'Type or paste text (Enter to send, Shift+Enter newline)...',
        zh: '输入或粘贴文本（Enter 发送，Shift+Enter 换行）...',
        ja: 'テキストを入力/貼付（Enterで送信、Shift+Enterで改行）...',
    },
    btn_send: {
        en: 'Send',
        zh: '发送',
        ja: '送信',
    },
    btn_save_snippet: {
        en: 'Save',
        zh: '存为片段',
        ja: '保存',
    },
    btn_pull_clipboard: {
        en: 'Pull',
        zh: '拉取剪贴板',
        ja: '取得',
    },
    pull_unsupported_title: {
        en: 'Remote device does not advertise clipboard support.',
        zh: '当前远端设备不支持剪贴板读取',
        ja: '接続先端末はクリップボードに対応していません。',
    },
    flag_sensitive: {
        en: 'Sensitive',
        zh: '敏感(不入历史)',
        ja: '機密(履歴除外)',
    },
    flag_enter: {
        en: '+Enter',
        zh: '+回车',
        ja: '+Enter',
    },
    mode_auto: {
        en: 'Auto',
        zh: '自动',
        ja: '自動',
    },
    mode_text: {
        en: 'Text',
        zh: '键入',
        ja: '入力',
    },
    mode_clipboard: {
        en: 'Clip',
        zh: '剪贴板',
        ja: 'クリップ',
    },
    tab_snippets: {
        en: 'Snippets ({count})',
        zh: '片段 ({count})',
        ja: 'スニペット ({count})',
    },
    tab_history: {
        en: 'History ({count})',
        zh: '历史 ({count})',
        ja: '履歴 ({count})',
    },
    search_placeholder: {
        en: 'Search title, content, or tag...',
        zh: '搜索标题、内容或标签...',
        ja: 'タイトル・内容・タグで検索...',
    },
    btn_new: {
        en: '+ New',
        zh: '+ 新建',
        ja: '+ 新規',
    },
    btn_export: {
        en: 'Export',
        zh: '导出',
        ja: '書出',
    },
    btn_import: {
        en: 'Import',
        zh: '导入',
        ja: '読込',
    },
    btn_clear_history: {
        en: 'Clear',
        zh: '清空',
        ja: '消去',
    },
    btn_clear_confirm: {
        en: 'Confirm?',
        zh: '确认清空?',
        ja: '消去確認?',
    },
    empty_snippets: {
        en: 'No snippets yet. Click "+ New" to save frequently used commands.',
        zh: '暂无快捷片段，点击「+ 新建」保存常用命令或账号',
        ja: 'スニペットがありません。「+ 新規」でよく使うコマンドを追加できます。',
    },
    empty_history: {
        en: 'History is empty. Sent text appears here; incoming clipboard requires enabling the host privacy toggle.',
        zh: '暂无记录。发出的文本会自动记录；接收远端剪贴板需先在宿主设置中开启广播开关。',
        ja: '履歴は空です。送信内容はここに記録されます（受信記録にはホスト側の許可設定が必要です）。',
    },
    empty_search: {
        en: 'No matching items.',
        zh: '没有匹配的结果',
        ja: '一致する項目がありません。',
    },
    badge_pinned: {
        en: 'PIN',
        zh: '置顶',
        ja: '固定',
    },
    badge_in: {
        en: 'IN',
        zh: '接收',
        ja: '受信',
    },
    badge_out: {
        en: 'OUT',
        zh: '发送',
        ja: '送信',
    },
    action_reveal: {
        en: 'Show/Hide',
        zh: '显示/隐藏',
        ja: '表示/非表示',
    },
    action_pin: {
        en: 'Pin/Unpin',
        zh: '置顶/取消置顶',
        ja: '固定切替',
    },
    action_edit: {
        en: 'Edit',
        zh: '编辑',
        ja: '編集',
    },
    action_to_snippet: {
        en: 'Save as snippet',
        zh: '保存为片段',
        ja: 'スニペット登録',
    },
    action_delete: {
        en: 'Delete',
        zh: '删除',
        ja: '削除',
    },
    editor_title_new: {
        en: 'New Snippet',
        zh: '新建片段',
        ja: '新規スニペット',
    },
    editor_title_edit: {
        en: 'Edit Snippet',
        zh: '编辑片段',
        ja: 'スニペット編集',
    },
    field_title: {
        en: 'Title (optional)',
        zh: '标题（可选）',
        ja: 'タイトル（任意）',
    },
    field_content: {
        en: 'Content',
        zh: '文本内容',
        ja: '内容',
    },
    field_tag: {
        en: 'Tag (optional)',
        zh: '标签（可选）',
        ja: 'タグ（任意）',
    },
    field_mode: {
        en: 'Send Mode',
        zh: '发送通道',
        ja: '送信方式',
    },
    field_append_enter: {
        en: 'Press Enter after sending',
        zh: '发送后自动按回车',
        ja: '送信後に Enter を押す',
    },
    field_sensitive: {
        en: 'Mask as sensitive content',
        zh: '作为敏感内容隐藏显示',
        ja: '機密情報としてマスク表示',
    },
    field_pinned: {
        en: 'Pin to top',
        zh: '置顶显示',
        ja: '上部に固定',
    },
    btn_cancel: {
        en: 'Cancel',
        zh: '取消',
        ja: 'キャンセル',
    },
    btn_save: {
        en: 'Save',
        zh: '保存',
        ja: '保存',
    },
    toast_sent_text: {
        en: 'Sent via TextEvent.',
        zh: '已通过键盘文本事件发送',
        ja: 'TextEvent で送信しました。',
    },
    toast_sent_clipboard: {
        en: 'Sent via Clipboard paste.',
        zh: '已通过剪贴板发送并粘贴',
        ja: 'クリップボード経由で送信しました。',
    },
    toast_not_streaming: {
        en: 'No active streaming session.',
        zh: '当前未处于串流状态',
        ja: '配信に接続されていません。',
    },
    toast_clipboard_unsupported: {
        en: 'Remote device does not support clipboard; cannot send non-ASCII text.',
        zh: '远端设备不支持剪贴板，无法自动发送非 ASCII 字符',
        ja: '接続先はクリップボード非対応のため、非ASCII文字を送信できません。',
    },
    toast_non_ascii_warn: {
        en: 'Sent non-ASCII text via TextEvent; characters may be dropped by the host.',
        zh: '已强行用键入模式发送非 ASCII 文本，远端可能会丢字',
        ja: '非ASCII文字を TextEvent で送信しました（文字欠落の可能性があります）。',
    },
    toast_pull_requested: {
        en: 'Requested remote clipboard.',
        zh: '已请求读取远端剪贴板',
        ja: 'リモートクリップボードの取得を要求しました。',
    },
    toast_clipboard_received: {
        en: 'Remote clipboard captured into history.',
        zh: '已记录远端剪贴板内容',
        ja: '受信したクリップボードを履歴に保存しました。',
    },
    toast_saved: {
        en: 'Snippet saved.',
        zh: '片段已保存',
        ja: 'スニペットを保存しました。',
    },
    toast_empty_content: {
        en: 'Content cannot be empty.',
        zh: '内容不能为空',
        ja: '内容を入力してください。',
    },
    toast_import_ok: {
        en: 'Imported {count} snippet(s).',
        zh: '已导入 {count} 条片段',
        ja: '{count} 件のスニペットを読み込みました。',
    },
    toast_import_fail: {
        en: 'Import failed: {error}',
        zh: '导入失败：{error}',
        ja: '読み込みに失敗しました: {error}',
    },
    toast_send_error: {
        en: 'Send failed: {error}',
        zh: '发送失败：{error}',
        ja: '送信に失敗しました: {error}',
    },
    tooltip_idle: {
        en: 'Quick Snippets & Clipboard',
        zh: '快捷片段 & 剪贴板',
        ja: 'スニペット & クリップボード',
    },
};

/**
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