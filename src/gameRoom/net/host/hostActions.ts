// hostActions.ts
// 主机侧校验客户端上报的方块/物品/动物动作。只在这里做最终判定与生效，
// 移动输入仍由 hostNet + player.ts 的既有队列处理，互不干扰。
import { apioxNet } from '../../../apiox/net.js';
import { remotePlayers, playerState } from '../../player.js';
import type { Players } from '../../player.js';
import { blockStateAt, blockTypeAt, chunk, isOutOfBounds } from '../../world.js';
import type { BlockState } from '../../world.js';
import { planBreak, applyBreakPlan, planPlacement, applyPlacement, pushBreakFx } from '../../multiplayer/blockActions.js';
import { createDrop, setDropPickupListener } from '../../dropped/droppedItem.js';
import { foodHeal } from '../../dropped/items.js';
import { door_openOrClose } from '../../nature/blockMecha/bmFunction.js';
import { animalArray } from '../../animals/animalIds.js';
import { animalInjured } from '../../animals/instance/generic.js';
import { HOST_PLAYER_ID } from '../../../../shared/netProtocol.js';
import type {
    AnimalAttackMessage,
    BlockActionMessage,
    BlockResultMessage,
    InventoryGrantMessage,
    ItemDropMessage,
    ItemUseMessage,
    LanEvent,
} from '../../../../shared/netProtocol.js';

// 客户端用 256px 判断可达，这里留一点格子半径与延迟余量，避免把正常操作误判为超距
const ACTION_REACH_PX: number = 320;
const ANIMAL_REACH_PX: number = 320;
// 允许客户端动作基于最多 4 个区块之前的世界坐标（覆盖世界左移的竞争窗口）
const MAX_SHIFT_CHUNKS: number = 4;

let active: boolean = false;
let offEvents: (() => void) | null = null;
const lastSeq: Map<string, number> = new Map();

function toInt(value: unknown, fallback: number): number {
    const num: number = Number(value);
    return Number.isFinite(num) ? Math.floor(num) : fallback;
}

function reserveSeq(sessionId: string, rawSeq: unknown): number {
    const seq: number = toInt(rawSeq, 0);
    if (seq <= 0) {return 0;}
    const last: number = lastSeq.get(sessionId) ?? 0;
    if (seq <= last) {return 0;}
    lastSeq.set(sessionId, seq);
    return seq;
}

/** 所有客户端动作共用的入口检查：玩家存在、存活、序号有效。 */
function beginAction(sessionId: string, rawSeq: unknown): { remote: Players; seq: number } | null {
    const remote: Players | undefined = remotePlayers.get(sessionId);
    if (remote === undefined || remote.hp <= 0) {return null;}
    const seq: number = reserveSeq(sessionId, rawSeq);
    if (seq === 0) {return null;}
    return { remote: remote, seq: seq };
}

/** 客户端动作前看到的方块状态是否仍与主机一致。 */
function matchesExpectedState(state: BlockState, action: BlockActionMessage): boolean {
    return state.type === toInt(action.expectedType, -9999)
        && state.behind === toInt(action.expectedBehind, -9999);
}

function sendResult(
    target: string,
    seq: number,
    accepted: boolean,
    kind: 'break' | 'place' | 'use',
    x: number,
    y: number
): void {
    const message: BlockResultMessage = {
        type: 'block:result',
        target: target,
        seq: seq,
        accepted: accepted,
        kind: kind,
        x: x,
        y: y,
    };
    apioxNet.sendHostMessage(message);
}

/** 把客户端动作坐标换算到主机当前世界坐标系；返回 null 表示坐标系不可信。 */
function normalizeActionX(x: number, leftNumber: number): number | null {
    const shiftCells: number = (chunk.left_number - leftNumber) * chunk.width;
    if (!Number.isFinite(shiftCells) || shiftCells < 0 || shiftCells > chunk.width * MAX_SHIFT_CHUNKS) {
        return null;
    }
    return x + shiftCells;
}

function withinReach(remote: Players, centerX: number, centerY: number, reachPx: number): boolean {
    const dx: number = centerX - remote.x;
    const dy: number = centerY - remote.y;
    return dx * dx + dy * dy <= reachPx * reachPx;
}

function withinCellReach(remote: Players, x: number, y: number): boolean {
    return withinReach(remote, (x + 0.5) * 64, (y + 0.5) * 64, ACTION_REACH_PX);
}

function handleBreak(
    sessionId: string,
    remote: Players,
    seq: number,
    action: BlockActionMessage,
    x: number,
    y: number
): void {
    if (!withinCellReach(remote, x, y)) {
        sendResult(sessionId, seq, false, 'break', x, y);
        return;
    }

    const state = blockStateAt(x, y);
    if (!matchesExpectedState(state, action)) {
        sendResult(sessionId, seq, false, 'break', x, y);
        return;
    }

    const item: number = toInt(action.item, -1);
    const plan = item < 0 ? null : planBreak(x, y, item, remote.state === playerState.swimming);
    if (plan === null) {
        sendResult(sessionId, seq, false, 'break', x, y);
        return;
    }

    applyBreakPlan(plan, item);
    // 让远端玩家的手臂真的挥一下；handRad 会随 players:state 同步给其他客户端
    remote.rightOnMouse = action.rightOnMouse === true;
    remote.needRotateHand = true;
    pushBreakFx(sessionId, x, y, plan.mineType);
    sendResult(sessionId, seq, true, 'break', x, y);
}

function handlePlace(
    sessionId: string,
    remote: Players,
    seq: number,
    action: BlockActionMessage,
    x: number,
    y: number
): void {
    if (!withinCellReach(remote, x, y)) {
        sendResult(sessionId, seq, false, 'place', x, y);
        return;
    }

    const state = blockStateAt(x, y);
    if (!matchesExpectedState(state, action)) {
        sendResult(sessionId, seq, false, 'place', x, y);
        return;
    }

    const item: number = toInt(action.item, -1);
    const plan = item < 0
        ? null
        : planPlacement(x, y, item, action.behind === true, action.rightOnMouse === true, true);
    if (plan === null) {
        sendResult(sessionId, seq, false, 'place', x, y);
        return;
    }

    applyPlacement(plan);
    sendResult(sessionId, seq, true, 'place', x, y);
}

function handleUse(
    sessionId: string,
    remote: Players,
    seq: number,
    action: BlockActionMessage,
    x: number,
    y: number
): void {
    if (!withinCellReach(remote, x, y)) {
        sendResult(sessionId, seq, false, 'use', x, y);
        return;
    }

    const expectedType: number = toInt(action.expectedType, -9999);
    if (blockTypeAt(x, y) !== expectedType) {
        sendResult(sessionId, seq, false, 'use', x, y);
        return;
    }

    door_openOrClose(x, y);
    sendResult(sessionId, seq, true, 'use', x, y);
}

function handleBlockAction(sessionId: string, action: BlockActionMessage): void {
    const ctx = beginAction(sessionId, action.seq);
    if (ctx === null) {return;}
    const remote: Players = ctx.remote;
    const seq: number = ctx.seq;

    const kind: 'break' | 'place' | 'use' = action.kind;
    if (kind !== 'break' && kind !== 'place' && kind !== 'use') {return;}

    const rawX: number = toInt(action.x, Number.NaN);
    const rawY: number = toInt(action.y, Number.NaN);
    const leftNumber: number = toInt(action.leftNumber, Number.NaN);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || !Number.isFinite(leftNumber)) {
        sendResult(sessionId, seq, false, kind, 0, 0);
        return;
    }

    const x: number | null = normalizeActionX(rawX, leftNumber);
    if (x === null || isOutOfBounds(rawY, x)) {
        sendResult(sessionId, seq, false, kind, x ?? rawX, rawY);
        return;
    }

    if (kind === 'break') {
        handleBreak(sessionId, remote, seq, action, x, rawY);
    } else if (kind === 'place') {
        handlePlace(sessionId, remote, seq, action, x, rawY);
    } else {
        handleUse(sessionId, remote, seq, action, x, rawY);
    }
}

function handleItemDrop(sessionId: string, action: ItemDropMessage): void {
    const ctx = beginAction(sessionId, action.seq);
    if (ctx === null) {return;}

    const item: number = toInt(action.item, -1);
    if (item < 0) {return;}
    createDrop(item, ctx.remote.x + ctx.remote.width / 2 + ctx.remote.face * 32, ctx.remote.y);
}

function handleItemUse(sessionId: string, action: ItemUseMessage): void {
    const ctx = beginAction(sessionId, action.seq);
    if (ctx === null) {return;}

    const heal: number = foodHeal(toInt(action.item, -1));
    if (heal <= 0) {return;}
    ctx.remote.hp = Math.min(20, ctx.remote.hp + heal); // hp 由既有的 players:state 回写给该客户端
}

function handleAnimalAttack(sessionId: string, action: AnimalAttackMessage): void {
    const ctx = beginAction(sessionId, action.seq);
    if (ctx === null) {return;}
    const remote: Players = ctx.remote;

    const animalId: number = toInt(action.animalId, -1);
    if (animalId < 0) {return;}
    const animal = animalArray.find((candidate): boolean => candidate.id === animalId);
    if (animal === undefined || animal.hp <= 0 || animal.isDying) {return;}

    if (!withinReach(
        remote,
        animal.x + animal.width / 2,
        animal.y + animal.height / 2,
        ANIMAL_REACH_PX
    )) {return;}

    animalInjured(animal, true, 1);
}

function handleRemotePickup(playerId: string, item: number): void {
    if (playerId === HOST_PLAYER_ID) {return;} // 主机玩家直接进本地背包，不需要发包
    const message: InventoryGrantMessage = {
        type: 'inventory:grant',
        target: playerId,
        item: item,
        num: 1,
    };
    apioxNet.sendHostMessage(message);
}

function handleEvent(event: LanEvent): void {
    switch (event.type) {
        case 'peer:join':
            lastSeq.set(event.sessionId, 0);
            break;
        case 'peer:leave':
            lastSeq.delete(event.sessionId);
            break;
        case 'block:action':
            handleBlockAction(event.sessionId, event.action);
            break;
        case 'item:drop':
            handleItemDrop(event.sessionId, event.action);
            break;
        case 'item:use':
            handleItemUse(event.sessionId, event.action);
            break;
        case 'animal:attack':
            handleAnimalAttack(event.sessionId, event.action);
            break;
        default:
            break;
    }
}

export function startHostAuthority(): void {
    if (active) {return;}
    active = true;
    lastSeq.clear();
    setDropPickupListener(handleRemotePickup);
    offEvents = apioxNet.onEvent(handleEvent, false);
}

export function stopHostAuthority(): void {
    if (!active) {return;}
    active = false;
    if (offEvents !== null) {
        offEvents();
        offEvents = null;
    }
    lastSeq.clear();
    setDropPickupListener(null);
}
