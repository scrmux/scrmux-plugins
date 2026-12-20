// index.js
import cssText from './style.css';
import templateHtml from './template.html?raw';
import { VirtualKeyboardController } from './vkbd-controller.js';

export default {
    id: 'scrmux.community.virtual-keyboard',

    setup(ctx) {
        ctx.ui.injectStyle(cssText);
        const overlay = ctx.ui.createOverlay('scrmux-vkbd-overlay');

        const controller = new VirtualKeyboardController({
            ctx,
            overlay,
            templateHtml,
        });

        const toggleBtn = ctx.ui.addButton({
            id: 'virtualKeyboardToggleBtn',
            onClick: () => controller.toggle(),
        });

        controller.attachToggleButton(toggleBtn);
        ctx.onCleanup(() => controller.destroy());
    },
};