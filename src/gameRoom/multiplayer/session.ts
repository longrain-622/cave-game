import type {
    LanPlayerProfile,
    LanPlayerProfileEntry,
    LanPlayerState,
    NetRole,
} from '../../../shared/netProtocol.js';

let role: NetRole = 'single';
let sessionId: string | null = null;
let lanPlayers: LanPlayerState[] = [];
let lanProfiles: LanPlayerProfileEntry[] = [];
// 当前对局所有玩家的外观资料；主机由 peer:join 写入，客户端由快照/player:join 写入
const playerProfiles: Map<string, LanPlayerProfile> = new Map();

export function setNetRole(nextRole: NetRole, nextSessionId: string | null = null): void {
    role = nextRole;
    sessionId = nextSessionId;
    if (nextRole !== 'client') {
        lanPlayers = [];
        lanProfiles = [];
    }
}

export function resetNetRole(): void {
    role = 'single';
    sessionId = null;
    lanPlayers = [];
    lanProfiles = [];
    playerProfiles.clear();
}

export function setLanPlayers(players: LanPlayerState[]): void {
    lanPlayers = players;
}

export function getLanPlayers(): LanPlayerState[] {
    return lanPlayers;
}

export function setLanProfiles(profiles: LanPlayerProfileEntry[]): void {
    lanProfiles = profiles;
}

export function getLanProfiles(): LanPlayerProfileEntry[] {
    return lanProfiles;
}

export function setPlayerProfile(playerId: string, profile: LanPlayerProfile): void {
    playerProfiles.set(playerId, profile);
}

export function getPlayerProfile(playerId: string): LanPlayerProfile | null {
    return playerProfiles.get(playerId) ?? null;
}

export function removePlayerProfile(playerId: string): void {
    playerProfiles.delete(playerId);
}

export function clearPlayerProfiles(): void {
    playerProfiles.clear();
}

export function getNetRole(): NetRole {
    return role;
}

export function getSessionId(): string | null {
    return sessionId;
}

export function isClient(): boolean {
    return role === 'client';
}

export function isHost(): boolean {
    return role === 'host';
}

export function isSingle(): boolean {
    return role === 'single';
}

/** 客户端是访客，退出时不能把主机世界写进本地存档。 */
export function isGuest(): boolean {
    return role === 'client';
}
