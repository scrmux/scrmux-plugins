// plugins/android-tv-remote/icons.js

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Crisp 24x24 inline SVG definitions (stroke-based unless fill=true).
 * Avoids OS-dependent emoji rendering across mobile and desktop browsers.
 */
const ICON_DEFS = Object.freeze({
    remote: {
        paths: ['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M12 6v4', 'M10 8h4', 'M9 15h.01', 'M15 15h.01', 'M9 18h.01', 'M15 18h.01'],
    },
    up: { paths: ['M6 15l6-6 6 6'] },
    down: { paths: ['M6 9l6 6 6-6'] },
    left: { paths: ['M15 6l-6 6 6 6'] },
    right: { paths: ['M9 6l6 6-6 6'] },
    back: { paths: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'] },
    home: { paths: ['M3 10.5L12 3l9 7.5', 'M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5'] },
    menu: { paths: ['M4 6h16', 'M4 12h16', 'M4 18h16'] },
    playPause: {
        paths: ['M4 6l8 6-8 6V6z', 'M15 6v12', 'M19 6v12'],
    },
    volDown: {
        paths: ['M11 5L6 9H3v6h3l5 4V5z', 'M15 12h5'],
    },
    volUp: {
        paths: ['M11 5L6 9H3v6h3l5 4V5z', 'M15 12h6', 'M18 9v6'],
    },
    mute: {
        paths: ['M11 5L6 9H3v6h3l5 4V5z', 'M16 9l5 6', 'M21 9l-5 6'],
    },
    rewind: {
        paths: ['M11 19l-8-7 8-7v14z', 'M21 19l-8-7 8-7v14z'],
    },
    fastForward: {
        paths: ['M3 5l8 7-8 7V5z', 'M13 5l8 7-8 7V5z'],
    },
    search: {
        paths: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35'],
    },
    power: {
        paths: ['M12 3v9', 'M6.3 6.3a8 8 0 1 0 11.4 0'],
    },
    dpad: {
        paths: ['M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3z'],
    },
    touchpad: {
        paths: ['M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z', 'M4 15h16', 'M12 15v6'],
    },
    keyboard: {
        paths: ['M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z', 'M7 9h.01', 'M11 9h.01', 'M15 9h.01', 'M7 13h.01', 'M11 13h.01', 'M15 13h.01', 'M8 16h8'],
    },
    chevronDown: { paths: ['M6 9l6 6 6-6'] },
    chevronUp: { paths: ['M6 15l6-6 6 6'] },
    close: { paths: ['M6 6l12 12', 'M18 6L6 18'] },
    backspace: {
        paths: ['M21 6H8l-5 6 5 6h13a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z', 'M12 9.5l5 5', 'M17 9.5l-5 5'],
    },
    enter: {
        paths: ['M19 6v6a2 2 0 0 1-2 2H5', 'M9 10l-4 4 4 4'],
    },
    grip: {
        paths: ['M9 6h.01', 'M9 12h.01', 'M9 18h.01', 'M15 6h.01', 'M15 12h.01', 'M15 18h.01'],
    },
});

/**
 * Create a crisp inline SVG element for a named icon.
 * @param {keyof typeof ICON_DEFS} name
 * @param {string} [className]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, className = 'scrmux-tv-remote-icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add(className);

    const def = ICON_DEFS[name];
    for (const d of def.paths) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.appendChild(path);
    }

    return svg;
}
