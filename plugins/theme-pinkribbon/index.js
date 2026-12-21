// /pinkribbon.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import styles from './style.css';
import styles_share from './style-share.css';
import styles_cursor from './style-cursor.css';
import styles_toolbar from './style-toolbar.css';
import styles_android_file from './style-android-file.css';
import styles_webterminal from './style-webterminal.css';
import styles_ocr_translate from './style-ocr-translate.css';
import styles_toolbar_layout from './style-toolbar-layout.css';
// import styles_plugin_store from './style-plugin-store.css';
import styles_statistics from './style-statistics.css';
import styles_mcp_visualizer from './style-mcp-visualizer.css';
import styles_mcp_agent from './style-mcp-agent.css';
import styles_vkbd from './style-vkbd.css';
/**
 * 蝴蝶结 SVG 生成（支持粉色与奶白色两种填充）
 * @param {string} className
 * @param {string} fillHex
 * @param {string} innerHex
 * @param {boolean} [withTails]
 * @returns {SVGSVGElement}
 */
function createBowSvg(className, fillHex, innerHex, withTails = false) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
        <svg class="scrmux-lace-bow ${className}" viewBox="0 0 46 34" fill="none" xmlns="http://www.w3.org/2000/svg">
            ${withTails ? `
                <path d="M19 17 L11 30 L16 28 L19 31 L22 18 Z" fill="${fillHex}" stroke="#b89a9e" stroke-width="1.8" stroke-linejoin="round"/>
                <path d="M27 17 L35 30 L30 28 L27 31 L24 18 Z" fill="${fillHex}" stroke="#b89a9e" stroke-width="1.8" stroke-linejoin="round"/>
            ` : ''}
            <path d="M22 14 L8 6 C5.5 4.8 4 6.8 4 10 V18 C4 21.2 5.5 23.2 8 22 L22 14 Z" fill="${fillHex}" stroke="#b89a9e" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M24 14 L38 6 C40.5 4.8 42 6.8 42 10 V18 C42 21.2 40.5 23.2 38 22 L24 14 Z" fill="${fillHex}" stroke="#b89a9e" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M18 14 L9 9.5 V18.5 Z" fill="${innerHex}"/>
            <path d="M28 14 L37 9.5 V18.5 Z" fill="${innerHex}"/>
            <rect x="19.5" y="10" width="7" height="8" rx="3.5" fill="${fillHex}" stroke="#b89a9e" stroke-width="1.8"/>
        </svg>
    `.trim();
    return /** @type {SVGSVGElement} */ (wrap.firstElementChild);
}

const TOOLBAR_THEME_VARS = {
    bg: 'linear-gradient(180deg, rgba(255, 250, 252, 0.94) 0%, rgba(255, 235, 243, 0.94) 100%)',
    backdrop: 'blur(10px)',
    border: '2px solid #bfa3a7',
    radius: '22px',
    shadow: '0 0 0 3px #ffffff, 0 8px 22px rgba(191, 163, 167, 0.35)',
    'btn-size': '36px',
    'icon-size': '18px',
    'btn-bg': 'rgba(255, 255, 255, 0.72)',
    'btn-color': '#8c6b70',
    'btn-hover-bg': '#ffe0ec',
    'btn-active-bg': '#ffb8d1',
    'btn-active-color': '#6e4e53',
    'sep-color': 'rgba(191, 163, 167, 0.45)',
};

export default definePlugin({
    id: 'scrmux.theme.pinkribbon',
    setup(ctx) {
        ctx.ui.injectStyle(styles);
        ctx.ui.injectStyle(styles_share);
        ctx.ui.injectStyle(styles_cursor);
        ctx.ui.injectStyle(styles_toolbar);
        ctx.ui.injectStyle(styles_android_file);
        ctx.ui.injectStyle(styles_webterminal);
        ctx.ui.injectStyle(styles_ocr_translate);
        ctx.ui.injectStyle(styles_toolbar_layout);
        // ctx.ui.injectStyle(styles_plugin_store);
        ctx.ui.injectStyle(styles_statistics);
        ctx.ui.injectStyle(styles_mcp_agent);
        ctx.ui.injectStyle(styles_mcp_visualizer);
        ctx.ui.injectStyle(styles_vkbd);

        // =====================================================================
        // 1. 全屏状态遮罩层（status-overlay 槽位）
        // =====================================================================
        const layer = ctx.ui.createOverlay('scrmux-lace-layer is-hidden');
        layer.style.cssText = '';

        const topTrim = document.createElement('div');
        topTrim.className = 'scrmux-lace-trim top';

        const bottomTrim = document.createElement('div');
        bottomTrim.className = 'scrmux-lace-trim bottom';

        const center = document.createElement('div');
        center.className = 'scrmux-lace-center';

        const barWrap = document.createElement('div');
        barWrap.className = 'scrmux-lace-bar-wrap';

        const barTrack = document.createElement('div');
        barTrack.className = 'scrmux-lace-bar-track';
        const barFill = document.createElement('div');
        barFill.className = 'scrmux-lace-bar-fill';
        barTrack.appendChild(barFill);

        const leftBow = createBowSvg('left', '#ffd3e3', '#ffebf2', false);
        const rightBow = createBowSvg('right', '#ffd3e3', '#ffebf2', false);
        const bottomBow = createBowSvg('bottom-center', '#fffcfe', '#ffe8f0', true);

        barWrap.append(barTrack, leftBow, rightBow, bottomBow);

        const labelRow = document.createElement('div');
        labelRow.className = 'scrmux-lace-label-row';

        const leftSparkle = document.createElement('span');
        leftSparkle.className = 'scrmux-lace-sparkle left';
        leftSparkle.textContent = '✦';

        const titleEl = document.createElement('span');
        titleEl.className = 'scrmux-lace-title';
        titleEl.textContent = 'NOW LOADING';

        const rightSparkle = document.createElement('span');
        rightSparkle.className = 'scrmux-lace-sparkle right';
        rightSparkle.textContent = '✦';

        labelRow.append(leftSparkle, titleEl, rightSparkle);

        const subEl = document.createElement('div');
        subEl.className = 'scrmux-lace-sub';

        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.className = 'scrmux-lace-btn';
        reloadBtn.textContent = 'RECONNECT';
        reloadBtn.hidden = true;
        reloadBtn.addEventListener(
            'click',
            () => {
                window.location.reload();
            },
            { signal: ctx.signal }
        );

        center.append(barWrap, labelRow, subEl, reloadBtn);
        layer.append(topTrim, center, bottomTrim);

        // =====================================================================
        // 2. 推流画布边框与两侧蕾丝点缀层
        // =====================================================================
        const frameLayer = ctx.ui.createOverlay('scrmux-lace-frame-layer is-hidden');
        frameLayer.style.cssText = '';

        const frameBox = document.createElement('div');
        frameBox.className = 'scrmux-lace-frame-box';

        const laceLeft = document.createElement('div');
        laceLeft.className = 'scrmux-lace-frame-lace left';

        const laceRight = document.createElement('div');
        laceRight.className = 'scrmux-lace-frame-lace right';

        // const frameBowTL = createBowSvg('frame-tl', '#ffd3e3', '#ffebf2', false);
        // const frameBowTR = createBowSvg('frame-tr', '#ffd3e3', '#ffebf2', false);

        const charmsLeft = document.createElement('div');
        charmsLeft.className = 'scrmux-lace-frame-charms left';
        charmsLeft.innerHTML = '<span>✦</span><span>♡</span><span>✦</span>';

        const charmsRight = document.createElement('div');
        charmsRight.className = 'scrmux-lace-frame-charms right';
        charmsRight.innerHTML = '<span>✦</span><span>♡</span><span>✦</span>';

        frameBox.append(laceLeft, laceRight, charmsLeft, charmsRight);
        frameLayer.appendChild(frameBox);

        let overlaySlotActive = false;
        let lastBoundsKey = '';

        function updateVideoFrame() {
            const state = ctx.session.getState()?.state || 'idle';
            if (!overlaySlotActive || state !== 'streaming' || document.fullscreenElement) {
                frameLayer.classList.add('is-hidden');
                lastBoundsKey = '';
                return;
            }

            const container = ctx.screen.getContainer();
            const res = ctx.screen.getVideoResolution();
            if (!container || !res?.width || !res?.height) {
                frameLayer.classList.add('is-hidden');
                return;
            }

            const rect = container.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            const containerRatio = rect.width / rect.height;
            const videoRatio = res.width / res.height;

            let renderW;
            let renderH;
            if (videoRatio > containerRatio) {
                renderW = rect.width;
                renderH = rect.width / videoRatio;
            } else {
                renderH = rect.height;
                renderW = rect.height * videoRatio;
            }

            const offsetX = Math.max(0, (rect.width - renderW) / 2);
            const offsetY = Math.max(0, (rect.height - renderH) / 2);

            // 四周均无留白（画面已铺满视口）时隐藏装饰框
            if (offsetX < 4 && offsetY < 4) {
                frameLayer.classList.add('is-hidden');
                lastBoundsKey = '';
                return;
            }

            const key = `${Math.round(offsetX)}:${Math.round(offsetY)}:${Math.round(renderW)}:${Math.round(renderH)}`;

            if (key !== lastBoundsKey) {
                lastBoundsKey = key;
                frameBox.style.left = `${offsetX}px`;
                frameBox.style.top = `${offsetY}px`;
                frameBox.style.width = `${renderW}px`;
                frameBox.style.height = `${renderH}px`;
                frameBox.dataset.hasSideLace = offsetX >= 22 ? 'true' : 'false';
                frameBox.dataset.hasSideCharms = offsetX >= 52 ? 'true' : 'false';
            }

            frameLayer.classList.remove('is-hidden');
        }

        function renderSnapshot(snapshot) {
            if (!overlaySlotActive) {
                layer.classList.add('is-hidden');
                frameLayer.classList.add('is-hidden');
                return;
            }

            const state = snapshot?.state || 'idle';
            const detail = snapshot?.detail || null;
            layer.dataset.state = state;

            if (state === 'streaming') {
                layer.classList.add('is-hidden');
                updateVideoFrame();
                return;
            }

            frameLayer.classList.add('is-hidden');

            if (state === 'idle') {
                layer.classList.add('is-hidden');
                return;
            }

            layer.classList.remove('is-hidden');

            if (state === 'loading') {
                titleEl.textContent = 'NOW LOADING';
                subEl.textContent = '';
                reloadBtn.hidden = true;
            } else if (state === 'no-signal') {
                if (ctx.screen.isPointerLocked()) {
                    ctx.screen.exitPointerLock();
                }
                titleEl.textContent = 'NO SIGNAL';
                subEl.textContent = detail?.message || (detail?.code ? `DISCONNECTED (${detail.code})` : '');
                reloadBtn.hidden = false;
            } else {
                titleEl.textContent = 'STANDBY';
                subEl.textContent = '';
                reloadBtn.hidden = true;
            }
        }

        const overlayMode = ctx.input.registerMode(
            'pastel-lace-overlay',
            {
                onActivate() {
                    overlaySlotActive = true;
                    renderSnapshot(ctx.session.getState());
                },
                onDeactivate() {
                    overlaySlotActive = false;
                    layer.classList.add('is-hidden');
                    frameLayer.classList.add('is-hidden');
                },
            },
            'status-overlay'
        );

        // =====================================================================
        // 3. 浮动工具栏外观定制（toolbar-theme 槽位）
        // =====================================================================
        let disposeToolbarBow = null;

        const toolbarMode = ctx.input.registerMode(
            'pastel-lace-toolbar',
            {
                onActivate() {
                    ctx.ui.toolbar.addClass('scrmux-theme-pinkribbon-toolbar');
                    ctx.ui.toolbar.setVars(TOOLBAR_THEME_VARS);

                    const crestBow = createBowSvg('scrmux-theme-pinkribbon-crest', '#ffd3e3', '#ffebf2', true);
                    disposeToolbarBow = ctx.ui.toolbar.addChrome(crestBow, 'before');
                },
                onDeactivate() {
                    ctx.ui.toolbar.removeClass('scrmux-theme-pinkribbon-toolbar');
                    const resetVars = Object.fromEntries(
                        Object.keys(TOOLBAR_THEME_VARS).map((k) => [k, null])
                    );
                    ctx.ui.toolbar.setVars(resetVars);
                    disposeToolbarBow?.();
                    disposeToolbarBow = null;
                },
            },
            'toolbar-theme'
        );

        overlayMode.activate();
        toolbarMode.activate();

        ctx.session.onStateChange(
            (snapshot) => renderSnapshot(snapshot),
            { immediate: true }
        );

        // 监听容器尺寸变化及远端设备横竖屏切换，保持画框严丝合缝
        const screenContainer = ctx.screen.getContainer();
        if (screenContainer && typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => updateVideoFrame());
            ro.observe(screenContainer);
            ctx.signal.addEventListener('abort', () => ro.disconnect(), { once: true });
        }

        const syncTimer = window.setInterval(updateVideoFrame, 400);
        ctx.signal.addEventListener('abort', () => window.clearInterval(syncTimer), { once: true });
        document.addEventListener('fullscreenchange', updateVideoFrame, { signal: ctx.signal });
    },
});