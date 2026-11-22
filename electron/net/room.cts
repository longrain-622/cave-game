import { Room, ServerError } from '@colyseus/core';
import type { Client } from '@colyseus/core';
import type {
    AnimalAttackMessage,
    BlockActionMessage,
    BlockResultMessage,
    EntitiesStateMessage,
    InventoryGrantMessage,
    InventoryStateMessage,
    ItemDropMessage,
    ItemUseMessage,
    LanPlayerProfile,
    PlayerInputMessage,
    PlayerJoinMessage,
    PlayerLeaveMessage,
    PlayerRespawnMessage,
    PlayerStatesMessage,
    SnapshotMessage,
    TimeMessage,
    WorldChunkMessage,
    WorldDiffMessage,
} from '../../shared/netProtocol.js';

// 主进程是 CJS，shared/netProtocol.ts 在 "type": "module" 下会编译为 ESM，
// 因此运行时常量在 CJS 侧各自声明；类型仍然复用 shared。
const MAX_LAN_CLIENTS: number = 4;
const MAX_USERNAME_LENGTH: number = 32;
const MAX_CUSTOM_SKIN_LENGTH: number = 2 * 1024 * 1024;
const CUSTOM_SKIN_PREFIX: string = 'data:image/png;base64,';

// 加入参数来自不可信的客户端：只保留合法字段，非法值回退默认外观
function sanitizeProfile(raw: any, fallbackName: unknown): LanPlayerProfile {
    const source: any = raw !== null && typeof raw === 'object' ? raw : null;
    const rawName: unknown = source !== null && typeof source.username === 'string'
        ? source.username
        : fallbackName;
    const trimmedName: string = typeof rawName === 'string' ? rawName.trim() : '';
    const username: string = (trimmedName === '' ? 'Player' : trimmedName).slice(0, MAX_USERNAME_LENGTH);

    let skin: number = 0;
    let customSkin: string | null = null;
    if (source !== null && source.skin === 1) {
        skin = 1;
    } else if (source !== null
        && source.skin === 2
        && typeof source.customSkin === 'string'
        && source.customSkin.startsWith(CUSTOM_SKIN_PREFIX)
        && source.customSkin.length <= MAX_CUSTOM_SKIN_LENGTH) {
        skin = 2;
        customSkin = source.customSkin;
    }

    return {
        username: username,
        skin: skin,
        customSkin: customSkin,
        isCustomSkinSlim: skin === 2 && source !== null && source.isCustomSkinSlim === true,
    };
}

interface LanRoomCreateOptions {
    hostToken: string;
    gameVersion: string;
    hostName: string;
    worldName: string;
}

export class CaveRoom extends Room {
    private hostToken: string = '';
    private gameVersion: string = '';
    private hostName: string = '';
    private worldName: string = '';
    private hostSessionId: string = '';
    private hostClient: Client | null = null;
    // 旁观者的外观资料：只在内存中保存，房间销毁即释放，不落盘
    private profiles: Map<string, LanPlayerProfile> = new Map();

    onCreate(options: LanRoomCreateOptions): void {
        if (!options || typeof options.hostToken !== 'string' || options.hostToken === '') {
            throw new Error('A host token is required to create a LAN room.');
        }

        this.hostToken = options.hostToken;
        this.gameVersion = options.gameVersion;
        this.hostName = options.hostName;
        this.worldName = options.worldName;

        this.maxClients = MAX_LAN_CLIENTS;
        this.autoDispose = false;
        this.metadata = {
            worldName: this.worldName,
            hostName: this.hostName,
            gameVersion: this.gameVersion,
            protocol: 1,
        };

        this.onMessage('snapshot', (client: Client, message: SnapshotMessage): void => {
            if (!this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || typeof message.target !== 'string') {return;}

            const target: Client | undefined = this.clients.find(
                (candidate: Client): boolean => candidate.sessionId === message.target
            );
            if (target !== undefined) {
                target.send('snapshot', message.snapshot);
            }
        });

        this.onMessage('world:diff', (client: Client, message: WorldDiffMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('world:diff', message);
        });

        this.onMessage('world:chunk', (client: Client, message: WorldChunkMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('world:chunk', message);
        });

        this.onMessage('players:state', (client: Client, message: PlayerStatesMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('players:state', message);
        });

        this.onMessage('player:join', (client: Client, message: PlayerJoinMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('player:join', message);
        });

        this.onMessage('player:leave', (client: Client, message: PlayerLeaveMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('player:leave', message);
        });

        this.onMessage('player:input', (client: Client, message: PlayerInputMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'player:input') {return;}
            this.sendToHost('player:input', {
                sessionId: client.sessionId,
                input: message,
            });
        });

        this.onMessage('player:respawn', (client: Client, message: PlayerRespawnMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'player:respawn') {return;}
            this.sendToHost('player:respawn', {
                sessionId: client.sessionId,
            });
        });

        // 客户端的方块/物品/动物动作：一律由服务端注入 sessionId，客户端无法伪造其他玩家
        this.onMessage('block:action', (client: Client, message: BlockActionMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'block:action') {return;}
            this.sendToHost('block:action', {
                sessionId: client.sessionId,
                action: message,
            });
        });

        this.onMessage('item:drop', (client: Client, message: ItemDropMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'item:drop') {return;}
            this.sendToHost('item:drop', {
                sessionId: client.sessionId,
                action: message,
            });
        });

        this.onMessage('item:use', (client: Client, message: ItemUseMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'item:use') {return;}
            this.sendToHost('item:use', {
                sessionId: client.sessionId,
                action: message,
            });
        });

        this.onMessage('animal:attack', (client: Client, message: AnimalAttackMessage): void => {
            if (this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || message.type !== 'animal:attack') {return;}
            this.sendToHost('animal:attack', {
                sessionId: client.sessionId,
                action: message,
            });
        });

        // 主机定向回执：方块动作结果 / 替客户端拾取的物品
        this.onMessage('block:result', (client: Client, message: BlockResultMessage): void => {
            if (!this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || typeof message.target !== 'string') {return;}
            this.sendToClient(message.target, 'block:result', message);
        });

        this.onMessage('inventory:grant', (client: Client, message: InventoryGrantMessage): void => {
            if (!this.isHost(client)) {return;}
            if (message === null || typeof message !== 'object' || typeof message.target !== 'string') {return;}
            this.sendToClient(message.target, 'inventory:grant', message);
        });

        this.onMessage('entities:state', (client: Client, message: EntitiesStateMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('entities:state', message);
        });

        this.onMessage('inventory:state', (client: Client, message: InventoryStateMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('inventory:state', message);
        });

        this.onMessage('time', (client: Client, message: TimeMessage): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('time', message.timer);
        });

        this.onMessage('host:stop', (client: Client): void => {
            if (!this.isHost(client)) {return;}
            this.broadcastToSpectators('host:stop', { reason: 'host-stopped' });
            this.clock.setTimeout((): void => { void this.disconnect(); }, 200);
        });
    }

    onAuth(_client: Client, options: any): any {
        if (options && typeof options.hostToken === 'string') {
            if (options.hostToken !== this.hostToken) {
                throw new ServerError(4001, 'Invalid host token.');
            }
            if (this.hostSessionId !== '') {
                throw new ServerError(4002, 'Host is already connected.');
            }
            if (options.version !== this.gameVersion) {
                throw new ServerError(4004, 'Game version mismatch.');
            }
            return { role: 'host' };
        }

        if (this.hostSessionId === '') {
            throw new ServerError(4003, 'Host is not ready.');
        }
        if (options?.version !== this.gameVersion) {
            throw new ServerError(4004, 'Game version mismatch.');
        }

        return { role: 'spectator' };
    }

    onJoin(client: Client, options: any, auth: any): void {
        const authData: any = auth ?? client.auth;
        if (authData && authData.role === 'host') {
            this.hostSessionId = client.sessionId;
            this.hostClient = client;
            return;
        }

        const profile: LanPlayerProfile = sanitizeProfile(options?.profile, options?.name);
        this.profiles.set(client.sessionId, profile);
        this.sendToHost('peer:join', {
            sessionId: client.sessionId,
            name: profile.username,
            profile: profile,
        });
    }

    onLeave(client: Client): void {
        if (client.sessionId === this.hostSessionId) {
            this.broadcastToSpectators('host:stop', { reason: 'host-left' });
            this.hostSessionId = '';
            this.hostClient = null;
            void this.disconnect();
            return;
        }

        this.profiles.delete(client.sessionId);
        this.sendToHost('peer:leave', { sessionId: client.sessionId });
    }

    private isHost(client: Client): boolean {
        return client.sessionId === this.hostSessionId;
    }

    private sendToHost(type: string, message: unknown): void {
        if (this.hostClient === null) {return;}
        try {
            this.hostClient.send(type, message);
        } catch (error) {
            console.warn('lan room cannot send to host', error);
        }
    }

    private sendToClient(sessionId: string, type: string, message: unknown): void {
        const target: Client | undefined = this.clients.find(
            (candidate: Client): boolean => candidate.sessionId === sessionId
        );
        if (target === undefined) {return;}
        try {
            target.send(type, message);
        } catch (error) {
            console.warn('lan room cannot send to client', error);
        }
    }

    private broadcastToSpectators(type: string, message: unknown): void {
        for (const client of this.clients) {
            if (client.sessionId === this.hostSessionId) {continue;}
            try {
                client.send(type, message);
            } catch (error) {
                console.warn('lan room cannot send to spectator', error);
            }
        }
    }
}
