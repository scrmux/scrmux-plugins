// packages/sdk-types/index.d.ts
declare module '@scrmux/sdk' {
    export const SDK_VERSION: '1.1.1';

    export const PACKET_TYPE: Readonly<{
        KEYBOARD: 0x00; // 与 keyboard.js 中的 TYPE_KEY = 0x00 对齐
        MOUSE: 0x01;
        TOUCH: 0x02;
        SCROLL: 0x03;
        PEN: 0x04;
        GET_CLIPBOARD: 0x08;
        SET_CLIPBOARD: 0x09;
        ROTATE: 0x0b;
        START_ANDROID_APP: 0x10;
        GAMEPAD: 0x20;
        CUSTOM_MIN: 0x80;
        CUSTOM_MAX: 0xfe;
    }>;

    export const INPUT_ACTION: Readonly<{
        DOWN: 0;
        UP: 1;
        MOVE: 2;
        CANCEL: 3;
        HOVER: 4;
    }>;

    export const MOUSE_BUTTON: Readonly<{
        NONE: 0;
        LEFT: 1;
        RIGHT: 2;
        MIDDLE: 4;
        BACK: 8;
        FORWARD: 16;
    }>;

    export interface VideoResolution {
        width: number;
        height: number;
    }

    export type ToolbarAnchor = 'right' | 'left' | 'top' | 'bottom';
    export type ToolbarOrientation = 'vertical' | 'horizontal';

    export interface ToolbarState {
        anchor: ToolbarAnchor | null;
        orientation: ToolbarOrientation;
        x: number;
        y: number;
        width: number;
        height: number;
        draggable: boolean;
    }

    export interface ToolbarDraggableOptions {
        snap?: boolean;
        autoOrientation?: boolean;
        handleSelector?: string | null;
    }

    export interface PluginToolbarController {
        getToolbarState(): ToolbarState;
        setVars(vars: Record<string, string | null | undefined>): void;
        addClass(...tokens: string[]): void;
        removeClass(...tokens: string[]): void;
        addChrome(element: Element, slot?: 'before' | 'after' | 'backdrop'): () => void;
        setOrientation(orientation: ToolbarOrientation): void;
        setAnchor(anchor: ToolbarAnchor, offsetRatio?: number): void;
        setPosition(pos: { x: number; y: number }): void;
        setDraggable(enabled: boolean, options?: ToolbarDraggableOptions): void;
        on(
            event: 'move' | 'snap' | 'resize' | 'orientationchange',
            handler: (state: ToolbarState) => void
        ): () => void;
    }

    export interface PluginSettingOption {
        label: string;
        value: string | number;
    }

    export interface PluginSettingField {
        key: string;
        label: string;
        description?: string;
        type: 'boolean' | 'string' | 'textarea' | 'password' | 'number' | 'select';
        default?: boolean | string | number;
        options?: Array<PluginSettingOption | string>;
        min?: number;
        max?: number;
        step?: number;
        rows?: number;
        placeholder?: string;
    }

    export interface PluginStorageChangeEvent<T = unknown> {
        key: string | null;
        newValue: T | undefined;
        oldValue: T | undefined;
        data: Record<string, unknown>;
    }

    /** 将 defaultValue 的字面量类型展宽为基础类型，同时对 null/undefined 回退为 unknown */
    export type StorageGetResult<T> = [T] extends [null | undefined]
        ? unknown
        : T extends string
        ? string
        : T extends number
        ? number
        : T extends boolean
        ? boolean
        : T;

    export type SessionLifecycleState = 'idle' | 'loading' | 'streaming' | 'connected' | 'no-signal';

    export interface SessionStateSnapshot {
        state: SessionLifecycleState;
        detail: Record<string, any> | null;
        updatedAt: number;
    }

    export interface RemoteStatsSnapshot {
        remoteRTT: number | null;
    }

    export const PERMISSIONS: Readonly<{
        INPUT: 'input';
        CLIPBOARD: 'clipboard';
        SCREEN: 'screen';
        UI: 'ui';
        NETWORK: 'network';
        STORAGE: 'storage';
        SYSTEM: 'system';
    }>;

    export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

    export const DEFAULT_GRANTED_PERMISSIONS: readonly [typeof PERMISSIONS.STORAGE];

    export type InputActionValue = (typeof INPUT_ACTION)[keyof typeof INPUT_ACTION];

    export type TargetPlatform = 'android' | 'linux' | 'windows' | 'macos' | 'other';
    export type RemoteAbilityName =
        | 'can_clipboard'
        | 'can_uhid'
        | 'can_gamepad'
        | 'can_input'
        | 'can_audio'
        | 'can_video'
        | 'can_shell';
    export type RemoteProtocolName = 'scrcpy' | 'sunshine' | 'gamestream' | 'vnc' | 'other';

    export class PluginPermissionError extends Error {
        readonly pluginId: string;
        readonly permission: Permission;
        readonly action: string;
        constructor(pluginId: string, permission: PermissionName, action: string);
    }

    export interface DriverCaps {
        abilities: number;
        platform: number;
        protocol: number;
    }

    export interface RemoteCapabilities {
        readonly caps: DriverCaps;
        isAndroid(): boolean;
        isLinux(): boolean;
        isWindows(): boolean;
        isMacOS(): boolean;
        isPlatformOther(): boolean;
        canClipboard(): boolean;
        canUhid(): boolean;
        canGamepad(): boolean;
        canInput(): boolean;
        canShell(): boolean;
        canAudio(): boolean;
        canVideo(): boolean;
        isProtocolScrcpy(): boolean;
        isProtocolSunshine(): boolean;
        isProtocolGamestream(): boolean;
        isProtocolVnc(): boolean;
        isProtocolOther(): boolean;
        checkAbility(ability: RemoteAbilityName | (string & {}) | number): boolean;
        checkProtocol(protocol: RemoteProtocolName | (string & {}) | number): boolean;
        checkPlatform(platform: TargetPlatform | (string & {}) | number): boolean;
    }

    export interface PluginMatchRule {
        /** 要求远端具备的能力开关，如 ['can_input'] */
        abilities?: Array<RemoteAbilityName | (string & {}) | number>;
        /** 限制生效的远端操作系统 */
        platforms?: Array<TargetPlatform | (string & {}) | number>;
        /** 限制生效的远端传输协议 */
        protocols?: Array<RemoteProtocolName | (string & {}) | number>;
        /** 权限位掩码，例如 0b010 (PERMISSION_CONTROL) */
        requiredPermissionMask?: number;
    }

    export interface ToolbarButtonManifestItem {
        id: string;
        title: string;
        titleKey?: string;
        iconPath?: string;
        icon?: string;
        toggle?: boolean;
    }

    export interface PluginManifest {
        id: string;
        name?: string;
        version?: string;
        sdkVersion?: string;
        description?: string;
        author?: string;
        category?: 'agent_tool' | 'agent_skill' | 'theme' | (string & {});
        tags?: string[];
        settings?: PluginSettingField[];
        /** 设为 'global' 时在启动阶段常驻挂载，不依赖 capabilities 握手，且断连时不被销毁 */
        scope?: 'session' | 'global';
        /** 系统内置标记（工具栏按钮自动归入 sep:system 之前） */
        isSystem?: boolean;
        /** 锁定启用状态，禁止被用户在界面或运行时禁用 */
        locked?: boolean;
        exclusiveSlot?: string;
        exclusiveSlots?: string[];
        /** 商店展示用的彩色图标 URL 或 data:image/...（优先级高于 iconPath） */
        icon?: string;
        /** 商店展示用的单色 24x24 SVG path 数据（无 icon 时作为兜底） */
        iconPath?: string;
        toolbarButtons?: ToolbarButtonManifestItem[];
        match?: PluginMatchRule;
        permissions?: Permission[];
    }

    export interface GamepadStatePayload {
        controllerNumber?: number;
        activeMask?: number;
        buttons?: number;
        lt?: number;
        rt?: number;
        lx?: number;
        ly?: number;
        rx?: number;
        ry?: number;
    }

    export interface PenStatePayload {
        action: number;
        toolType?: number;
        buttons?: number;
        posX?: number;
        posY?: number;
        pressure?: number;
        rotation?: number;
        tilt?: number;
    }

    export interface InputModeCallbacks {
        onActivate?: () => void;
        onDeactivate?: () => void;
    }

    export interface InputModeHandle {
        /** 激活当前模式，会自动停用同槽位中其他已激活的模式 */
        activate(): boolean;
        /** 主动停用当前模式 */
        deactivate(): void;
        /** 切换激活状态，返回切换后的激活状态 */
        toggle(): boolean;
        /** 查询当前模式是否处于激活状态 */
        isActive(): boolean;
        /** 销毁该模式注册 */
        dispose(): void;
    }

    export interface ToolbarButtonOptions {
        id: string;
        title?: string;
        titleKey?: string;
        icon?: string;
        iconPath?: string;
        toggle?: boolean;
        className?: string;
        onClick?: (event: MouseEvent) => void;
    }

    export type ToolbarToken =
        | `${string}:${string}` // 按钮: "<pluginId>:<buttonId>"
        | `sep:${string}`       // 普通分隔符: "sep:<uid>"
        | `fold:${string}`;     // 可折叠分隔符: "fold:<uid>"

    export interface ToolbarLayoutEntry {
        token: ToolbarToken;
        kind: 'button' | 'separator' | 'fold';
        pluginId?: string;
        buttonId?: string;
        title?: string;
        iconPath?: string;
        icon?: string;
        toggle?: boolean;
        isSystem?: boolean;
        mounted?: boolean;
        registered?: boolean;
        expanded?: boolean;
    }

    export interface PluginContext {
        readonly pluginId: string;
        /** 插件卸载时触发 abort，可直接传入 addEventListener(..., { signal: ctx.signal }) */
        readonly signal: AbortSignal;

        /** 注册插件卸载时的状态清理回调（如释放按住的键鼠按键） */
        onCleanup(fn: () => void): void;

        readonly screen: Readonly<{
            /** 监听视频流分辨率变化（默认 immediate: true，有当前值时立即回调一次） */
            onResolutionChange(
                callback: (resolution: VideoResolution) => void,
                options?: { immediate?: boolean }
            ): () => void;
            /** 需要 'screen' 权限 */
            getRemoteCanvas(): HTMLCanvasElement | null;
            /** 需要 'screen' 权限 */
            getSrCanvas(): HTMLCanvasElement | null;
            /** 需要 'input' 权限 */
            getInputSurface(): HTMLElement | null;
            getContainer(): HTMLElement | null;
            getVideoResolution(): VideoResolution | null | undefined;
            normalizeCoords(x: number, y: number): { x: number; y: number };
            requestFullscreen(): void;
            /** 需要 'input' 权限 */
            requestPointerLock(): void;
            exitPointerLock(): void;
            isPointerLocked(): boolean;
            getSrStats(): {
                fps: number | null;
                outputResolution: VideoResolution | undefined;
            };
            /** 需要 'screen' 权限 */
            setSrStatsEnabled(enabled: boolean): void;
            /** 需要 'screen' 权限 */
            requestSrStats(): void;
            /** 需要 'system' 权限 */
            syncInputSurfaceBounds(): void;
        }>;

        readonly net: Readonly<{
            getProtocol(): 'webrtc' | 'websocket' | string | undefined;
            getSessionId(): string | undefined;
            getCapabilities(): RemoteCapabilities | undefined;
            /** 需要 'input' 权限 */
            sendMouse(
                action: InputActionValue,
                dx: number,
                dy: number,
                buttons?: number,
                wheelX?: number,
                wheelY?: number
            ): void;
            /** 需要 'input' 权限 */
            sendKeyboard(
                action: InputActionValue,
                keyCode: number,
                repeat?: number,
                modifiers?: number
            ): void;
            sendText(text: string): void;
            onClipboard(callback: (text: string) => void): () => void;
            /** 需要 'input' 权限 */
            sendTouch(
                action: InputActionValue,
                ptrId: number,
                x: number,
                y: number,
                pressure?: number,
                buttons?: number
            ): void;
            /** 需要 'input' 权限 */
            sendPen(state: PenStatePayload): void;
            /** 需要 'input' 权限 */
            sendScroll(
                x: number,
                y: number,
                hScroll: number,
                vScroll: number,
                buttons?: number
            ): void;
            /** 需要 'input' 权限 */
            sendGamepad(state: GamepadStatePayload): void;
            /** 需要 'input' 权限 */
            sendUHID(packet: ArrayBuffer | ArrayBufferView): void;
            /** 需要 'input' 权限 */
            sendRotate(): void;
            /** 请求远端设备发送剪贴板内容（协议 0x08），需要 'clipboard' 权限 */
            getClipboard(copyKey?: number): void;
            /** 向远端设备写入剪贴板内容（协议 0x09），需要 'clipboard' 权限 */
            setClipboard(text: string, paste?: boolean): void;
            /** 发送 0x80..0xFE 自定义扩展包，需要 'network' 权限 */
            sendCustom(opcode: number, payload?: Uint8Array | ArrayBuffer, ordered?: boolean): void;
            /** 监听来自远端的 0x80..0xFE 自定义扩展包，返回取消监听函数，需要 'network' 权限 */
            onCustomPacket(
                opcode: number,
                callback: (dataView: DataView, rawBuffer: ArrayBuffer) => void
            ): () => void;
            /** 发送原始二进制帧，需要 'network' 权限 */
            sendRaw(packet: ArrayBuffer | ArrayBufferView, ordered?: boolean): void;
            ping(timeoutMs?: number): Promise<number | null>;
            requestRemoteRTT(): void;
            getWebRTCStats(): Promise<RTCStatsReport | null>;
        }>;

        readonly ui: Readonly<{
            toolbar: PluginToolbarController;
            toast(message: string, duration?: number): void;
            /** 注册点击商店齿轮按钮时的自定义配置回调（卸载时自动注销） */
            onConfigure(callback: () => void): () => void;
            /** 需要 'ui' 权限 */
            addButton(options: ToolbarButtonOptions): HTMLButtonElement;
            /** 在视频画面上方创建覆盖层容器（默认 pointer-events: none），需要 'ui' 权限 */
            createOverlay(className?: string): HTMLDivElement;
            /** 注入样式表，卸载时自动移除，需要 'ui' 权限 */
            injectStyle(cssText: string): HTMLStyleElement;
            /** 通过外链注入样式表，卸载时自动移除，需要 'ui' 权限 */
            injectStyleUrl(url: string): HTMLLinkElement;
            /** 以下三个方法需要 'ui' 权限（供布局编辑器插件使用） */
            getToolbarLayout(): ToolbarLayoutEntry[];
            setToolbarLayout(tokens: ToolbarToken[]): void;
            resetToolbarLayout(): void;
        }>;

        readonly input: Readonly<{
            /** 注册互斥输入模式，默认归入 'pointer' 槽位 */
            registerMode(
                modeId: string,
                callbacks: InputModeCallbacks,
                slotName?: 'pointer' | 'gamepad' | 'status-overlay' | string
            ): InputModeHandle;
            getActiveMode(slotName?: string): string | null;
            onSlotChange(
                slotName: string,
                listener: (activeFullModeId: string | null) => void
            ): () => void;
        }>;

        readonly services: Readonly<{
            /** 向其他插件暴露可调用能力，卸载时自动注销 */
            register<T extends (...args: any[]) => any>(serviceName: string, handler: T): () => void;
            has(serviceName: string): boolean;
            /** 若提供方插件未启用则返回 undefined */
            invoke<R = unknown>(serviceName: string, ...args: unknown[]): R | undefined;
            /** 若服务不存在则抛出异常 */
            invokeStrict<R = unknown>(serviceName: string, ...args: unknown[]): R;
            emit<T = unknown>(eventName: string, payload?: T): void;
            on<T = unknown>(eventName: string, listener: (payload: T) => void): () => void;
        }>;

        readonly storage: Readonly<{
            /** 默认已授予 'storage' 权限 */
            get<T = unknown>(key: string): T;
            get<T>(key: string, defaultValue: T): StorageGetResult<T>;
            set(key: string, value: unknown): void;
            remove(key: string): void;
            getAll(): Record<string, unknown>;
            clear(): void;
            onChange(callback: (event: PluginStorageChangeEvent) => void): () => void;
        }>;

        readonly i18n: Readonly<{
            t(key: string, paramsOrFallback?: Record<string, unknown> | string, fallback?: string): string;
            getLang(): string;
        }>;

        readonly session: Readonly<{
            getConfigValue(key: string): string | undefined;
            /** 获取当前会话关联的远程设备 UUID */
            getCurrentDeviceUUID(): string | undefined;
            /** 需要 'screen' 权限 */
            getStreamWorker(): Worker | undefined;
            /** 获取当前会话连接状态快照 */
            getState(): SessionStateSnapshot;
            /** 获取远程统计信息 */
            getRemoteStats(): RemoteStatsSnapshot;
            /** 监听会话状态流转（默认 immediate: true 立即回调一次当前状态） */
            onStateChange(
                callback: (snapshot: SessionStateSnapshot) => void,
                options?: { immediate?: boolean }
            ): () => void;
        }>;
    }

    export interface PluginDefinition extends PluginManifest {
        /** 插件挂载入口，支持同步或异步初始化 */
        setup(ctx: PluginContext): void | Promise<void>;
    }

    export function definePlugin(definition: PluginDefinition): Readonly<PluginDefinition>;

    export interface AgentToolDefinition {
        name: string;
        description: string;
        parameters?: Record<string, any>;
    }

    export interface AgentToolResult {
        content: string;
        image?: string;
        isError?: boolean;
    }

    export type AgentToolExecutor = (
        args: Record<string, any>,
        meta: { signal?: AbortSignal }
    ) => Promise<string | AgentToolResult> | string | AgentToolResult;

    export interface AgentSkillDefinition {
        name: string;
        description: string;
        content: string | ((meta: { signal?: AbortSignal }) => Promise<string> | string);
    }

    export function registerAgentTool(
        ctx: PluginContext,
        tool: AgentToolDefinition,
        execute: AgentToolExecutor
    ): () => void;

    export function registerAgentSkill(
        ctx: PluginContext,
        skill: AgentSkillDefinition
    ): () => void;
}


declare module '*.css' {
    const content: string;
    export default content;
}

declare module '*.svg' {
    const content: string;
    export default content;
}

declare module '*?raw' {
    const content: string;
    export default content;
}