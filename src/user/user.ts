import localforage from 'localforage';
import { getRandomInt } from '../constants/utils.js';
import { log } from '../apiox/method.js';
import type { LanPlayerProfile } from '../../shared/netProtocol.js';

export enum skinState {
    steve, alex, custom
}

export interface UserMessage {
    username: string;
    skin: skinState;
    customSkin: string | null;
    isCustomSkinSlim: boolean;
}

export interface SettingMessage {
    phoneButton_isOpening: boolean;
    screenRotate_isOpening: boolean;
    lang: string;
}

const USER_MESSAGE_KEY: string = 'userMessage';
const CUSTOM_SKIN_PREFIX: string = 'data:image/png;base64,';
const USERNAME_MAX_LENGTH: number = 32;

let saveQueue: Promise<void> | null = null;
let loadPromise: Promise<UserMessage> | null = null;

// 当前用户数据：内存中的唯一来源，修改后调用 saveUserMessage 落盘
export const userMessage: UserMessage = {
    username: '',
    skin: skinState.steve,
    customSkin: null,
    isCustomSkinSlim: false,
};

export function randomUserName(): string {
    const newName = (): string => {
        switch (getRandomInt(0, 9)) {
            case 0: return 'Steve';
            case 1: return 'Alex';
            case 2: return 'Tom';
            case 3: return 'David';
            case 4: return 'Trevor';
            case 5: return 'Aylene';
            case 6: return 'Henry';
            case 7: return 'Lochin';
            case 8: return 'Leonhard';
            case 9: return 'Mark';
        }
        return 'Hello';
    };
    const newSurname = (): string => {
        switch (getRandomInt(0, 9)) {
            case 0: return 'Philips';
            case 1: return 'Brown';
            case 2: return 'Hoson';
            case 3: return 'Adams';
            case 4: return 'Jackson';
            case 5: return 'Harris';
            case 6: return 'Walker';
            case 7: return 'John';
            case 8: return 'Scott';
            case 9: return 'Green';
        }
        return 'Player';
    };
    const randomNumber = (): string => {
        let num: string = '';
        for (let i = 0; i < 4; i++) {
            num = num + String(getRandomInt(0, 9));
        }
        return num;
    };

    const name: string = newName();
    const surname: string = newSurname();
    const randomNum: string = randomNumber();

    return name + surname + randomNum;
}

// 没有任何可用数据时恢复为默认用户：Steve 皮肤 + 随机用户名
function resetUserMessage(): void {
    userMessage.username = randomUserName();
    userMessage.skin = skinState.steve;
    userMessage.customSkin = null;
    userMessage.isCustomSkinSlim = false;
}

// 用户名不能为空；没有用户名时即时生成一个，避免界面出现空名字
export function ensureDefaultUserMessage(): void {
    if (userMessage.username.trim() === '') {
        userMessage.username = randomUserName();
    }
    if (userMessage.customSkin === null && userMessage.skin === skinState.custom) {
        userMessage.skin = skinState.steve;
    }
}

function isSkinState(value: unknown): value is skinState {
    return value === skinState.steve || value === skinState.alex || value === skinState.custom;
}

// 把存储中的字段逐项校验后合并进内存数据；返回是否有字段被修复
function applyStoredUserMessage(stored: Partial<UserMessage>): boolean {
    let changed: boolean = false;

    if (typeof stored.username === 'string' && stored.username.trim() !== '') {
        userMessage.username = stored.username.trim();
    } else {
        userMessage.username = randomUserName();
        changed = true;
    }

    if (isSkinState(stored.skin)) {
        userMessage.skin = stored.skin;
    } else {
        userMessage.skin = skinState.steve;
        changed = true;
    }

    if (typeof stored.customSkin === 'string' && stored.customSkin.startsWith(CUSTOM_SKIN_PREFIX)) {
        userMessage.customSkin = stored.customSkin;
    } else {
        userMessage.customSkin = null;
        if (userMessage.skin === skinState.custom) {
            userMessage.skin = skinState.steve;
            changed = true;
        }
    }

    if (typeof stored.isCustomSkinSlim === 'boolean') {
        userMessage.isCustomSkinSlim = stored.isCustomSkinSlim;
    } else {
        userMessage.isCustomSkinSlim = false;
        changed = true;
    }

    return changed;
}

/** 生成跨进程传输的玩家资料；只有 custom 皮肤才携带 PNG 数据 */
export function getLanProfile(): LanPlayerProfile {
    const username: string = userMessage.username.trim().slice(0, USERNAME_MAX_LENGTH);
    const customSkin: string | null = userMessage.skin === skinState.custom ? userMessage.customSkin : null;
    const skin: skinState = customSkin === null && userMessage.skin === skinState.custom
        ? skinState.steve
        : userMessage.skin;

    return {
        username: username === '' ? 'Player' : username,
        skin: skin,
        customSkin: customSkin,
        isCustomSkinSlim: userMessage.isCustomSkinSlim,
    };
}

/** 从 localforage 读取用户数据；读不到或数据损坏时恢复默认值并写回 */
export function loadUserMessage(): Promise<UserMessage> {
    // 多处会同时等待用户数据（开始界面、加入房间、进入游戏）；共用同一次加载，
    // 避免后一次读取把刚修改的内存数据覆盖回旧值。
    if (loadPromise === null) {
        loadPromise = loadUserMessageOnce();
    }
    return loadPromise;
}

async function loadUserMessageOnce(): Promise<UserMessage> {
    try {
        const stored: Partial<UserMessage> | null = await localforage.getItem<Partial<UserMessage>>(USER_MESSAGE_KEY);
        if (stored === null) {
            ensureDefaultUserMessage();
            await saveUserMessage();
            return userMessage;
        }
        if (applyStoredUserMessage(stored)) {
            await saveUserMessage();
        }
    } catch (error) {
        log.warn('user.ts cannot load the user message', error);
        resetUserMessage();
    }
    ensureDefaultUserMessage();
    return userMessage;
}

/** 把当前用户数据写入 localforage；连续调用时按顺序串行落盘，避免旧快照覆盖新数据 */
export async function saveUserMessage(): Promise<void> {
    const snapshot: UserMessage = {
        username: userMessage.username,
        skin: userMessage.skin,
        customSkin: userMessage.customSkin,
        isCustomSkinSlim: userMessage.isCustomSkinSlim,
    };
    const previous: Promise<void> = saveQueue !== null ? saveQueue : Promise.resolve();
    const next: Promise<void> = previous.then(async (): Promise<void> => {
        await localforage.setItem(USER_MESSAGE_KEY, snapshot);
    }).catch((error: unknown): void => {
        log.warn('user.ts cannot save the user message', error);
    });
    saveQueue = next;
    await next;
}
