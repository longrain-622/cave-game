// clientActions.ts
// 客户端方块/物品动作：本地预测 + 发送给主机 + 按回执回退。
// 只处理自己的动作；世界 diffs/chunks 仍由 clientNet 应用，本模块排在它之后监听。
import { apioxNet } from '../../../apiox/net.js';
import { apioxTime } from '../../../apiox/time.js';
import { player, playerState } from '../../player.js';
import { mouse } from '../../mouse.js';
import { inventory, widgets, pickupObj, consumeSelectedSlot } from '../../gui/gameGUI/inventory.js';
import { Slots } from '../../gui/gameGUI/inventoryConfig.js';
import { uistate } from '../../gui/uiState.js';
import {
    installBlockPrediction,
    setPredictedBlockState,
    getPredictedBlockState,
    clearPredictedBlockState,
    clearAllPredictedBlockStates,
    shiftPredictedBlockStates,
    screenToCell,
    runMiningTick,
    planPlacement,
    isPlaceableItem,
    isDoorBlock,
} from '../../multiplayer/blockActions.js';
import { blockStateAt, isOutOfBounds, chunk } from '../../world.js';
import { eventBus } from '../../others/eventBus.js';
import { eventBusSwitch } from '../../gameState.js';
import { idOfBlock } from '../../nature/blockMecha/blocks.js';
import { isFoodItem } from '../../dropped/items.js';
import { getSessionId } from '../../multiplayer/session.js';
import type {
    BlockActionMessage,
    BlockResultMessage,
    InventoryGrantMessage,
    LanEvent,
    WorldChunkMessage,
    WorldDiffMessage,
} from '../../../../shared/netProtocol.js';
import type { BlockState } from '../../world.js';

const PENDING_TIMEOUT_MS: number = 5000;

interface PendingAction {
    seq: number;
    kind: 'break' | 'place';
    cells: { x: number; y: number }[];
    /** 该动作本地已经扣掉的物品；-1 表示不需要归还。 */
    restoreItem: number;
    createdAt: number;
}

/** 已确认动作的覆盖层兜底清理时间：正常情况下 world:diff 会先清掉。 */
interface ConfirmedCell {
    x: number;
    y: number;
    clearAt: number;
    /** 只清理自己确认的那份预测，避免误清同一格后续的新预测。 */
    state: BlockState;
}

const CONFIRMED_CLEAR_MS: number = 500;

let active: boolean = false;
let offEvents: (() => void) | null = null;
let actionSeq: number = 0;
const pending: Map<number, PendingAction> = new Map();
const confirmed: ConfirmedCell[] = [];

function sendBlockAction(
    seq: number,
    kind: 'break' | 'place' | 'use',
    x: number,
    y: number,
    item: number,
    behind: boolean,
    rightOnMouse: boolean,
    expectedType: number,
    expectedBehind: number
): void {
    const action: BlockActionMessage = {
        type: 'block:action',
        seq: seq,
        kind: kind,
        x: x,
        y: y,
        item: item,
        behind: behind,
        rightOnMouse: rightOnMouse,
        expectedType: expectedType,
        expectedBehind: expectedBehind,
        leftNumber: chunk.left_number,
    };
    apioxNet.sendClientMessage(action);
}

function rollbackPending(action: PendingAction): void {
    for (const cell of action.cells) {
        clearPredictedBlockState(cell.x, cell.y);
    }
    if (action.restoreItem >= 0) {
        pickupObj(action.restoreItem);
    }
}

function expirePending(now: number): void {
    for (const [seq, action] of pending) {
        if (now - action.createdAt <= PENDING_TIMEOUT_MS) {continue;}
        rollbackPending(action);
        pending.delete(seq);
    }

    // 已确认的预测：等 diff 清掉；万一主机那次 setWorldState 没有产生变化，就在这里兜底清掉
    for (let i = confirmed.length - 1; i >= 0; i--) {
        const cell: ConfirmedCell = confirmed[i];
        if (now < cell.clearAt) {continue;}
        if (getPredictedBlockState(cell.x, cell.y) === cell.state) {
            clearPredictedBlockState(cell.x, cell.y);
        }
        confirmed.splice(i, 1);
    }
}

/** 每个客户端逻辑步调用：更新鼠标格子、挖掘进度、完成预测。 */
export function clientActionTick(delta: number): void {
    if (!active) {return;}
    expirePending(apioxTime.now());

    const cell = screenToCell(player.x, player.y, player.screen_x, player.screen_y, mouse.x, mouse.y);
    mouse.world_x = cell.x;
    mouse.world_y = cell.y;

    const taking: Slots = inventory.items[widgets.select];
    const mining = runMiningTick(
        delta,
        mouse,
        uistate.invenUI_isOpening(),
        player.hp,
        player.state === playerState.swimming,
        taking.item,
        taking.mine_speed
    );

    if (mining.active && !player.needRotateHand) {player.needRotateHand = true;}
    if (mining.plan === null) {return;}

    const plan = mining.plan;
    eventBusSwitch.blockBreak.push(plan.mineType);
    setPredictedBlockState(plan.x, plan.y, plan.next);
    const seq: number = ++actionSeq;
    pending.set(seq, {
        seq: seq,
        kind: 'break',
        cells: [{ x: plan.x, y: plan.y }],
        restoreItem: -1,
        createdAt: apioxTime.now(),
    });
    sendBlockAction(seq, 'break', plan.x, plan.y, taking.item, false, player.rightOnMouse, plan.previous.type, plan.previous.behind);
}

/** 右键：门交互 / 放置 / 使用食物。由 mouseInput 的客户端分支调用。 */
export function clientPlaceOrUse(shiftKey: boolean): void {
    if (!active) {return;}
    if (uistate.invenUI_isOpening() || player.hp <= 0) {return;}

    const cell = screenToCell(player.x, player.y, player.screen_x, player.screen_y, mouse.x, mouse.y);
    mouse.world_x = cell.x;
    mouse.world_y = cell.y;
    if (!mouse.can_use || isOutOfBounds(cell.y, cell.x)) {return;}

    const state = blockStateAt(cell.x, cell.y);
    const type: number = state.type;

    // 本轮客户端不支持箱子/熔炉/工作台 GUI；右键这些方块不做任何事
    if (type === idOfBlock.chest || type === idOfBlock.furnace || type === idOfBlock.crafting_table) {
        return;
    }

    if (isDoorBlock(type)) {
        const useSeq: number = ++actionSeq;
        sendBlockAction(
            useSeq,
            'use',
            cell.x,
            cell.y,
            inventory.items[widgets.select].item,
            false,
            false,
            type,
            state.behind
        );
    }

    const taking: Slots = inventory.items[widgets.select];
    if (taking.num < 1) {return;}

    const placeable: boolean = isPlaceableItem(taking.item);

    if (placeable) {
        const plan = planPlacement(cell.x, cell.y, taking.item, shiftKey, player.rightOnMouse, mouse.can_use);
        if (plan === null) {return;}

        const seq: number = ++actionSeq;
        if (plan.kind === 'cells') {
            for (const placed of plan.cells) {
                setPredictedBlockState(placed.x, placed.y, placed.state);
            }
        }
        consumeSelectedSlot();
        eventBus.emit('block:put', taking.item);
        pending.set(seq, {
            seq: seq,
            kind: 'place',
            cells: plan.kind === 'cells'
                ? plan.cells.map((placed): { x: number; y: number } => ({ x: placed.x, y: placed.y }))
                : [],
            restoreItem: taking.item,
            createdAt: apioxTime.now(),
        });
        sendBlockAction(
            seq,
            'place',
            cell.x,
            cell.y,
            taking.item,
            shiftKey,
            player.rightOnMouse,
            type,
            state.behind
        );
        return;
    }

    if (isFoodItem(taking.item)) {
        const item: number = taking.item;
        const seq: number = ++actionSeq;
        consumeSelectedSlot();
        apioxNet.sendClientMessage({ type: 'item:use', seq: seq, item: item });
    }
}

/** 客户端丢弃当前选中物品。 */
export function clientDropItem(): void {
    if (!active || player.hp <= 0) {return;}
    const taking: Slots = inventory.items[widgets.select];
    if (taking.num < 1) {return;}
    const item: number = taking.item;
    consumeSelectedSlot();
    apioxNet.sendClientMessage({ type: 'item:drop', seq: ++actionSeq, item: item });
}

/** 客户端攻击动物；伤害由主机校验并生效。 */
export function clientAttackAnimal(animalId: number): void {
    if (!active) {return;}
    apioxNet.sendClientMessage({ type: 'animal:attack', seq: ++actionSeq, animalId: animalId });
}

function isForMe(target: string): boolean {
    const ownId: string | null = getSessionId();
    return ownId !== null && target === ownId;
}

function handleBlockResult(message: BlockResultMessage): void {
    if (!isForMe(message.target)) {return;}

    const action: PendingAction | undefined = pending.get(message.seq);
    if (action === undefined) {return;}

    if (!message.accepted) {
        rollbackPending(action); // 挖掘弹回 / 放置弹回并归还物品
    } else {
        // accepted 时覆盖层保留到 world:diff 到达；这里加一个兜底清理时间
        const clearAt: number = apioxTime.now() + CONFIRMED_CLEAR_MS;
        for (const cell of action.cells) {
            const predicted: BlockState | undefined = getPredictedBlockState(cell.x, cell.y);
            if (predicted === undefined) {continue;}
            confirmed.push({ x: cell.x, y: cell.y, clearAt: clearAt, state: predicted });
        }
    }
    pending.delete(message.seq);
}

function handleInventoryGrant(message: InventoryGrantMessage): void {
    if (!isForMe(message.target)) {return;}

    const count: number = Math.max(0, Math.min(64, Math.floor(Number(message.num)) || 0));
    for (let i = 0; i < count; i++) {
        pickupObj(message.item);
    }
    if (count > 0) {eventBusSwitch.itemPickup += count;}
}

function handleWorldDiff(message: WorldDiffMessage): void {
    for (const cell of message.cells) {
        if (isOutOfBounds(cell.y, cell.x)) {continue;}
        clearPredictedBlockState(cell.x, cell.y); // 主机状态永远优先
    }
}

function handleWorldChunk(message: WorldChunkMessage): void {
    if (message.behind) {return;}
    const columns: number = chunk.width;
    shiftPredictedBlockStates(columns);
    for (const action of pending.values()) {
        for (const cell of action.cells) {
            cell.x += columns;
        }
    }
    for (const cell of confirmed) {
        cell.x += columns;
    }
}

function handleEvent(event: LanEvent): void {
    switch (event.type) {
        case 'block:result':
            handleBlockResult(event.data);
            break;
        case 'inventory:grant':
            handleInventoryGrant(event.data);
            break;
        case 'world:diff':
            handleWorldDiff(event.data);
            break;
        case 'world:chunk':
            handleWorldChunk(event.data);
            break;
        default:
            break;
    }
}

export function startClientActions(): void {
    if (active) {return;}
    active = true;
    actionSeq = 0;
    pending.clear();
    confirmed.length = 0;
    installBlockPrediction();
    offEvents = apioxNet.onEvent(handleEvent, false);
}

export function stopClientActions(): void {
    if (!active) {return;}
    active = false;
    if (offEvents !== null) {
        offEvents();
        offEvents = null;
    }
    for (const action of pending.values()) {
        rollbackPending(action);
    }
    pending.clear();
    confirmed.length = 0;
    clearAllPredictedBlockStates();
}
