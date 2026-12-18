// blockActions.ts
// 方块动作的纯逻辑：客户端预测覆盖层、挖掘/放置计划、破坏特效队列。
import {
    BlockState,
    blockStateAt,
    blockTypeAt,
    chunk,
    isOutOfBounds,
    isBlockFold,
    newBlockState,
    normalizeBlockState,
    setPredictedStateResolver,
    markLightDirty,
    setWorldState,
} from '../world.js';
import { idOfBlock, canBehind } from '../nature/blockMecha/blocks.js';
import { idOfItem } from '../dropped/itemIds.js';
import { createDrop, lookDrops } from '../dropped/droppedItem.js';
import { calculateHardness } from '../dropped/minetool.js';
import { Slots } from '../gui/gameGUI/inventoryConfig.js';
import { lowest_point } from '../nature/createWorld.js';
import { breakChest } from '../gui/gameGUI/blockGUI/chest.js';
import { breakFurnace } from '../gui/gameGUI/blockGUI/furnace.js';
import { eventBusSwitch } from '../gameState.js';
import { isHost } from './session.js';
import { createMiningParticles, createBreakBurst } from '../particle.js';

interface PredictedCell {
    x: number;
    y: number;
    state: BlockState;
}

const predictedStates: Map<number, PredictedCell> = new Map();

function cellKey(x: number, y: number): number {
    return x * 256 + y; // y 在 0..255，x 可正可负，数字 key 避免每次读取都分配字符串
}

function resolvePredictedState(x: number, y: number): BlockState | undefined {
    return predictedStates.get(cellKey(x, y))?.state;
}

/** 由客户端联网模块在进入游戏后调用；主机/单机不安装，覆盖层恒为空。 */
export function installBlockPrediction(): void {
    setPredictedStateResolver(resolvePredictedState);
}

export function getPredictedBlockState(x: number, y: number): BlockState | undefined {
    return predictedStates.get(cellKey(x, y))?.state;
}

export function setPredictedBlockState(x: number, y: number, state: BlockState): void {
    predictedStates.set(cellKey(x, y), { x: x, y: y, state: state });
    markLightDirty({ x: x, y: y });
}

export function clearPredictedBlockState(x: number, y: number): void {
    if (predictedStates.delete(cellKey(x, y))) {
        markLightDirty({ x: x, y: y });
    }
}

export function clearAllPredictedBlockStates(): void {
    for (const cell of predictedStates.values()) {
        markLightDirty({ x: cell.x, y: cell.y });
    }
    predictedStates.clear();
}

/** 世界左侧扩展后，预测格子的数组坐标整体右移。 */
export function shiftPredictedBlockStates(columns: number): void {
    if (columns === 0 || predictedStates.size === 0) {return;}

    const entries: PredictedCell[] = Array.from(predictedStates.values());
    predictedStates.clear();
    for (const cell of entries) {
        const x: number = cell.x + columns;
        predictedStates.set(cellKey(x, cell.y), { x: x, y: cell.y, state: cell.state });
    }
}

export interface MiningCursor {
    isDown: boolean;
    downingButton: number;
    can_use: boolean;
    world_x: number;
    world_y: number;
    timer: number;
    destory: number;
    blockhardness: number;
    last_world_x: number;
    last_world_y: number;
    last_tool: number;
    last_targetBlock: number;
}

/** 屏幕坐标（内部 1280×720）→ 世界格坐标；主机与客户端共用同一映射。 */
export function screenToCell(
    playerX: number,
    playerY: number,
    screenX: number,
    screenY: number,
    mouseX: number,
    mouseY: number
): { x: number; y: number } {
    return {
        x: Math.round((playerX + mouseX - screenX) / 64),
        y: Math.round((playerY + mouseY - screenY) / 64),
    };
}

/** 该格当前要挖的是前景还是背景方块。 */
export function mineTypeOf(state: BlockState): { mineBehind: boolean; mineType: number } {
    const mineBehind: boolean = state.type === idOfBlock.air && state.behind !== idOfBlock.air;
    return {
        mineBehind: mineBehind,
        mineType: mineBehind ? state.behind : state.type,
    };
}

/**
 * 与 mouse.ts 原逻辑一致：目标/工具/方块变化时重置并重算硬度，否则累计计时。
 * 不满足挖掘条件时把 timer/destory 清零。
 */
export function updateMiningProgress(
    delta: number,
    cursor: MiningCursor,
    mineType: number,
    toolItem: number,
    mineSpeed: number,
    swimming: boolean
): void {
    if (
        cursor.isDown &&
        cursor.downingButton === 0 &&
        mineType !== idOfBlock.air &&
        !isBlockFold({ x: cursor.world_x, y: cursor.world_y })
    ) {
        if (
            cursor.last_world_x !== cursor.world_x ||
            cursor.last_world_y !== cursor.world_y ||
            cursor.last_tool !== toolItem ||
            cursor.last_targetBlock !== mineType
        ) {
            cursor.timer = 0;
            cursor.destory = 0;
            cursor.last_world_x = cursor.world_x;
            cursor.last_world_y = cursor.world_y;
            cursor.last_tool = toolItem;
            cursor.last_targetBlock = mineType;
            cursor.blockhardness = calculateHardness(mineType, toolItem, mineSpeed, swimming);
        }

        if (cursor.blockhardness !== -1) {
            cursor.timer += delta;
            if (cursor.timer > cursor.blockhardness) {
                cursor.timer = 0;
                cursor.destory++;
            }
        }
    } else {
        cursor.timer = 0;
        cursor.destory = 0;
    }
}

export interface MiningTickResult {
    /** 本步刚好挖穿时返回破坏计划；平时为 null。 */
    plan: BreakPlan | null;
    /** 当前是否处于有效挖掘状态（用于驱动手臂动画）。 */
    active: boolean;
}

/**
 * 一个逻辑步的完整挖掘流程：计时/硬度、门槛、持续碎屑、完成时的爆发粒子。
 * 主机和客户端都调用它，区别只在拿到 plan 之后（主机写入世界，客户端预测并发包）。
 */
export function runMiningTick(
    delta: number,
    cursor: MiningCursor,
    uiBlocked: boolean,
    hp: number,
    swimming: boolean,
    toolItem: number,
    mineSpeed: number
): MiningTickResult {
    const state: BlockState = blockStateAt(cursor.world_x, cursor.world_y);
    const target = mineTypeOf(state);
    updateMiningProgress(delta, cursor, target.mineType, toolItem, mineSpeed, swimming);

    const active: boolean = !uiBlocked
        && cursor.can_use
        && hp > 0
        && cursor.isDown
        && cursor.downingButton === 0
        && target.mineType !== idOfBlock.air
        && cursor.blockhardness !== -1;
    if (!active) {return { plan: null, active: false };}

    createMiningParticles(target.mineType, cursor.world_x, cursor.world_y);
    if (cursor.destory <= 9) {return { plan: null, active: true };}

    cursor.destory = 0;
    cursor.timer = 0;
    const plan = planBreak(cursor.world_x, cursor.world_y, toolItem, swimming);
    if (plan === null) {return { plan: null, active: true };}

    createBreakBurst(plan.mineType, plan.x, plan.y);
    return { plan: plan, active: true };
}

export interface BreakPlan {
    x: number;
    y: number;
    mineType: number;
    mineBehind: boolean;
    previous: BlockState;
    next: BlockState;
}

/** 计算一次破坏的结果；返回 null 表示该方块不可挖（空气/折叠/硬度无限）。 */
export function planBreak(
    x: number,
    y: number,
    toolItem: number,
    swimming: boolean
): BreakPlan | null {
    if (isOutOfBounds(y, x)) {return null;}
    const state: BlockState = blockStateAt(x, y);
    const target = mineTypeOf(state);
    const mineBehind: boolean = target.mineBehind;
    const mineType: number = target.mineType;
    if (mineType === idOfBlock.air) {return null;}
    if (isBlockFold({ x: x, y: y })) {return null;}

    const mineSpeed: number = new Slots(toolItem, 1).mine_speed;
    if (calculateHardness(mineType, toolItem, mineSpeed, swimming) === -1) {return null;}

    let rawNext: BlockState;
    if (mineBehind) {
        rawNext = newBlockState(state.type, idOfBlock.air, state.direction, state.condition);
    } else if (state.behind === idOfBlock.stone_dark) {
        rawNext = newBlockState(idOfBlock.stone_dark);
    } else {
        const leftBlock: number = y > lowest_point ? idOfBlock.stone_dark : idOfBlock.air;
        rawNext = newBlockState(leftBlock, state.behind);
    }

    return {
        x: x,
        y: y,
        mineType: mineType,
        mineBehind: mineBehind,
        previous: state,
        next: normalizeBlockState(state, rawNext),
    };
}

/** 主机侧执行破坏：箱子/熔炉掉落、掉落物、音效、世界写入。粒子由调用方生成。 */
export function applyBreakPlan(plan: BreakPlan, toolItem: number): void {
    const dropType: number = lookDrops(plan.mineType, toolItem);
    eventBusSwitch.blockBreak.push(plan.mineType);
    createDrop(dropType, plan.x * 64, plan.y * 64);
    breakChest(plan.x, plan.y);
    breakFurnace(plan.x, plan.y);
    setWorldState({ x: plan.x, y: plan.y }, plan.next);
}

export interface PlacedCell {
    x: number;
    y: number;
    state: BlockState;
}

export type PlacementPlan =
    | { kind: 'cells'; cells: PlacedCell[] }
    | { kind: 'drop'; x: number; y: number; item: number };

/** 目标格四邻至少一个非空气、目标本身是空气、且不能是四面封闭的折叠格。 */
export function computeCanPut(x: number, y: number, canUse: boolean): boolean {
    if (!canUse) {return false;}
    if (isOutOfBounds(y - 1, x - 1) || isOutOfBounds(y + 1, x + 1)) {return false;}
    return (
        (
            blockTypeAt(x - 1, y) !== idOfBlock.air ||
            blockTypeAt(x + 1, y) !== idOfBlock.air ||
            blockTypeAt(x, y - 1) !== idOfBlock.air ||
            blockTypeAt(x, y + 1) !== idOfBlock.air
        ) &&
        blockTypeAt(x, y) <= idOfBlock.air &&
        !isBlockFold({ x: x, y: y })
    );
}

function keepBehindOf(state: BlockState): number {
    return state.type === idOfBlock.stone_dark ? idOfBlock.stone_dark : state.behind;
}

/** 能作为方块放置的物品（普通方块 / 门 / 火把）；主机判定与客户端预测共用。 */
export function isPlaceableItem(item: number): boolean {
    return item >= 0 && (item < 512 || item === idOfItem.oak_door || item === idOfItem.torch);
}

/** 是否为任意一种门方块（含开关状态）。 */
export function isDoorBlock(type: number): boolean {
    return type === idOfBlock.oak_door_bottom ||
        type === idOfBlock.oak_door_top ||
        type === idOfBlock.oak_door_bottom_open ||
        type === idOfBlock.oak_door_top_open;
}

function planTorch(
    x: number,
    y: number,
    rightOnMouse: boolean,
    state: BlockState
): PlacementPlan | null {
    if (isBlockFold({ x: x, y: y })) {return null;}
    if (blockTypeAt(x, y) > idOfBlock.air) {return null;}

    let direction: number = -1;
    if (blockTypeAt(x, y + 1) > idOfBlock.air) {
        direction = 2;
    } else {
        const leftSolid: boolean = blockTypeAt(x - 1, y) > idOfBlock.air;
        const rightSolid: boolean = blockTypeAt(x + 1, y) > idOfBlock.air;
        if (leftSolid && rightSolid) {
            direction = rightOnMouse ? 0 : 1;
        } else if (leftSolid) {
            direction = 1;
        } else if (rightSolid) {
            direction = 0;
        } else if (state.behind !== idOfBlock.air) {
            direction = 2;
        }
    }
    if (direction === -1) {return null;}

    const next: BlockState = newBlockState(idOfBlock.torch, keepBehindOf(state), direction);
    return {
        kind: 'cells',
        cells: [{ x: x, y: y, state: normalizeBlockState(state, next) }],
    };
}

/**
 * 计算一次放置的结果，规则与 mouseInput.putBlock 完全一致：
 * 背景层放置 / 火把贴墙 / 双格门 / 普通方块；门上方被占时返回 drop。
 */
export function planPlacement(
    x: number,
    y: number,
    item: number,
    behind: boolean,
    rightOnMouse: boolean,
    canUse: boolean
): PlacementPlan | null {
    if (!canUse || isOutOfBounds(y, x)) {return null;}
    const state: BlockState = blockStateAt(x, y);

    if (behind) {
        if (item >= 512 || state.type === idOfBlock.stone_dark || state.behind !== idOfBlock.air || !canBehind(item)) {
            return null;
        }
        const next: BlockState = newBlockState(state.type, item, state.direction, state.condition);
        return {
            kind: 'cells',
            cells: [{ x: x, y: y, state: normalizeBlockState(state, next) }],
        };
    }

    if (!isPlaceableItem(item)) {return null;}

    if (item === idOfItem.torch) {
        return planTorch(x, y, rightOnMouse, state);
    }

    if (!computeCanPut(x, y, canUse)) {return null;}

    if (item === idOfItem.oak_door) {
        if (!isOutOfBounds(y - 1, x) && blockTypeAt(x, y - 1) === idOfBlock.air) {
            const topState: BlockState = blockStateAt(x, y - 1);
            const bottom: BlockState = newBlockState(idOfBlock.oak_door_bottom, keepBehindOf(state));
            const top: BlockState = newBlockState(idOfBlock.oak_door_top, keepBehindOf(topState));
            return {
                kind: 'cells',
                cells: [
                    { x: x, y: y, state: normalizeBlockState(state, bottom) },
                    { x: x, y: y - 1, state: normalizeBlockState(topState, top) },
                ],
            };
        }
        return { kind: 'drop', x: x, y: y, item: item };
    }

    const keep: number = state.type === idOfBlock.stone_dark ? idOfBlock.stone_dark : state.behind;
    const next: BlockState = newBlockState(item, keep);
    return {
        kind: 'cells',
        cells: [{ x: x, y: y, state: normalizeBlockState(state, next) }],
    };
}

/** 主机侧执行放置。 */
export function applyPlacement(plan: PlacementPlan): void {
    if (plan.kind === 'drop') {
        createDrop(plan.item, plan.x * 64, plan.y * 64);
        return;
    }
    for (const cell of plan.cells) {
        setWorldState({ x: cell.x, y: cell.y }, cell.state);
    }
}

export interface BreakFx {
    actor: string;
    x: number;
    y: number;
    type: number;
    /** 入队时的左侧区块数；世界左移后发送方据此把坐标换算到当前世界。 */
    leftNumber: number;
}

const breakFxQueue: BreakFx[] = [];

/** 只有主机需要广播；单机/客户端不入队，避免队列无限增长。 */
export function pushBreakFx(actor: string, x: number, y: number, type: number): void {
    if (!isHost()) {return;}
    breakFxQueue.push({ actor: actor, x: x, y: y, type: type, leftNumber: chunk.left_number });
}

export function drainBreakFx(): BreakFx[] {
    return breakFxQueue.splice(0);
}
