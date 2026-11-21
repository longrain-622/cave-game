// 局域网协议：主进程、preload 与渲染进程共享的纯类型/常量。
// 这里不允许 import DOM 或 Node API，避免两端编译目标互相污染。

export type NetRole = 'single' | 'host' | 'client';

export const NET_PROTOCOL_VERSION: number = 1;
export const DEFAULT_LAN_PORT: number = 2567;
export const MAX_LAN_CLIENTS: number = 4;
export const HOST_PLAYER_ID: string = 'host';

export interface LanWorldEntry {
    id: string;
    roomId: string;
    worldName: string;
    hostName: string;
    players: number;
    maxPlayers: number;
    address: string;
    port: number;
    version: string;
}

export interface LanPaletteState {
    type: number;
    behind: number;
    direction: number;
    condition: number;
}

export interface LanSlot {
    item: number;
    num: number;
    durability: number;
}

/**
 * 玩家外观资料：客户端加入房间前上报，服务端只在内存保存（不落盘），
 * 随后原样转给主机并由主机同步给所有客户端。
 */
export interface LanPlayerProfile {
    username: string;
    /** 0 = steve，1 = alex，2 = custom（与 user.ts 的 skinState 数值一致）。 */
    skin: number;
    /** 自定义皮肤的 PNG data URL；仅 skin === 2 时有效。 */
    customSkin: string | null;
    isCustomSkinSlim: boolean;
}

/** 某个玩家的外观资料；快照里用它一次性下发所有在场玩家。 */
export interface LanPlayerProfileEntry {
    playerId: string;
    profile: LanPlayerProfile;
}

/** 单个玩家在网络上的权威状态。 */
export interface LanPlayerState {
    playerId: string;
    hp: number;
    x: number;
    y: number;
    face: number;
    acc: number;
    legRad: number;
    handRad: number;
    needRotateHand: boolean;
    isRotateRighthand: boolean;
    rightOnMouse: boolean;
    state: number;
    selectedSlot: number;
    /** 主机真正消费过的最后一个输入 tick；0 表示还没消费过任何输入。 */
    ackInputTick: number;
    /** 主机消费 ackInputTick 那一帧结束时的权威位置，客户端回滚时拿它和本地历史比对。 */
    ackX: number;
    ackY: number;
    /** ackInputTick 那一帧结束时的物理状态；客户端重放必须从这些值开始才能和主机一致。 */
    ackHsp: number;
    ackVsp: number;
    ackVyCarry: number;
    ackCanJump: boolean;
}

/** 客户端移动/跳跃输入；由服务端注入 sessionId 后转给主机。 */
export interface PlayerInputState {
    left: number;
    right: number;
    jumpHeld: boolean;
    jumpPressed: boolean;
    acc: number;
    face: number;
    uiBlocked: boolean;
    tick: number; // 客户端帧号 用于回滚重放对齐
}

export interface PlayerInputMessage extends PlayerInputState {
    type: 'player:input';
    seq: number;
}

export interface PlayerRespawnMessage {
    type: 'player:respawn';
    seq: number;
}

export type ClientToServerMessage = PlayerInputMessage | PlayerRespawnMessage;

/** 客户端进入主机世界所需的最小快照，形状与 WorldArchive 兼容。 */
export interface LanSnapshot {
    name: string;
    version: string;
    world: number[][];
    palette: LanPaletteState[];
    lowestPoint: number;
    leftNumber: number;
    seed: number;
    skyTimer: number;
    player: {
        hp: number;
        x: number;
        y: number;
    };
    players: LanPlayerState[];
    /** 所有在场玩家的用户名/皮肤；加入时一次性下发，不随每帧状态重复发送。 */
    profiles: LanPlayerProfileEntry[];
    inventory: {
        items: LanSlot[];
    };
}

/**
 * 一帧内所有玩家的权威状态。
 * 合并成一条消息发送，避免每个玩家各自占用一次 IPC / WebSocket 往返。
 */
export interface PlayerStatesMessage {
    type: 'players:state';
    players: LanPlayerState[];
}

export interface PlayerJoinMessage {
    type: 'player:join';
    player: LanPlayerState;
    profile: LanPlayerProfile;
}

export interface PlayerLeaveMessage {
    type: 'player:leave';
    playerId: string;
}

export interface InventoryStateMessage {
    type: 'inventory:state';
    items: LanSlot[];
    selectedSlot: number;
}

export interface TimeMessage {
    type: 'time';
    timer: number;
}

export interface WorldDiffCell {
    x: number;
    y: number;
    index: number;
}

export interface WorldDiffMessage {
    type: 'world:diff';
    cells: WorldDiffCell[];
    /** 调色板只在增长时下发；未携带时客户端沿用自己的调色板。 */
    palette?: LanPaletteState[];
}

export interface WorldChunkMessage {
    type: 'world:chunk';
    behind: boolean;
    chunkData: number[][];
    /** 调色板只在增长时下发；未携带时客户端沿用自己的调色板。 */
    palette?: LanPaletteState[];
    chunkNum: number;
    chunkStartX: number;
    chunkLeftNumber: number;
}

export interface SnapshotMessage {
    type: 'snapshot';
    target: string;
    snapshot: LanSnapshot;
}

export interface HostStopMessage {
    type: 'host:stop';
}

export type HostToServerMessage =
    | SnapshotMessage
    | WorldDiffMessage
    | WorldChunkMessage
    | PlayerStatesMessage
    | PlayerJoinMessage
    | PlayerLeaveMessage
    | InventoryStateMessage
    | TimeMessage
    | HostStopMessage;

export interface HostStartOptions {
    worldName: string;
    gameVersion: string;
    hostName: string;
    port?: number;
}

export interface HostStartResult {
    port: number;
    roomId: string;
    addresses: string[];
}

export interface JoinOptions {
    address: string;
    port: number;
    gameVersion: string;
    playerName: string;
    /** 加入前上报的外观资料，服务端只存内存。 */
    profile: LanPlayerProfile;
    /** 局域网列表里的房间 id；有值时用 joinById，避免客户端意外创建新房间。 */
    roomId?: string;
}

export interface JoinResult {
    snapshot: LanSnapshot;
    sessionId: string;
    roomId: string;
}

export type LanEvent =
    | { type: 'peer:join'; sessionId: string; name: string; profile: LanPlayerProfile }
    | { type: 'peer:leave'; sessionId: string }
    | { type: 'players:state'; players: LanPlayerState[] }
    | { type: 'player:join'; player: LanPlayerState; profile: LanPlayerProfile }
    | { type: 'player:leave'; playerId: string }
    | { type: 'player:input'; sessionId: string; input: PlayerInputState }
    | { type: 'player:respawn'; sessionId: string }
    | { type: 'inventory:state'; data: InventoryStateMessage }
    | { type: 'world:diff'; data: WorldDiffMessage }
    | { type: 'world:chunk'; data: WorldChunkMessage }
    | { type: 'time'; timer: number }
    | { type: 'host:stop'; reason?: string }
    | { type: 'net:error'; message: string }
    | { type: 'discovered:worlds'; worlds: LanWorldEntry[] };

/** preload 通过 contextBridge 暴露给渲染进程的 API。 */
export interface CavegameLanApi {
    startHost(options: HostStartOptions): Promise<HostStartResult>;
    stopHost(): Promise<void>;
    join(options: JoinOptions): Promise<JoinResult>;
    leave(): Promise<void>;
    sendHostMessage(message: HostToServerMessage): void;
    sendClientMessage(message: ClientToServerMessage): void;
    onEvent(callback: (event: LanEvent) => void, replayQueued?: boolean): () => void;
    startDiscovery(): Promise<void>;
    stopDiscovery(): Promise<void>;
    refreshDiscovery(): Promise<LanWorldEntry[]>;
    getDiscoveredWorlds(): Promise<LanWorldEntry[]>;
}
