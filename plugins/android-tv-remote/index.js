// plugins/android-tv-remote/index.js
import { definePlugin } from '@scrmux/sdk';
import { AndroidTvRemoteController } from './controller.js';
import styles from './style.css';

export default definePlugin({
    id: 'community.android-tv-remote',

    setup(ctx) {
        ctx.ui.injectStyle(styles);
        const overlay = ctx.ui.createOverlay('scrmux-tv-remote-overlay');
        const controller = new AndroidTvRemoteController({ ctx, overlay });

        const toggleBtn = ctx.ui.addButton({
            id: 'androidTvRemoteToggleBtn',
            onClick: () => controller.toggle(),
        });

        controller.attachToggleButton(toggleBtn);
        ctx.onCleanup(() => controller.destroy());
    },
});
