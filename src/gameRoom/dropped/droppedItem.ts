import { place_meeting } from '../world.js';
import { getRandomInt } from '../../constants/utils.js';
import { point_coll_rect, distance } from '../math.js';
import { player, remotePlayers } from '../player.js';
import type { Players } from '../player.js';
import { pickupObj, inventory, widgets } from '../gui/gameGUI/inventory.js';
import { Slots } from '../gui/gameGUI/inventoryConfig.js';
import { idOfItem } from './itemIds.js';
import { idOfBlock } from '../nature/blockMecha/blocks.js';
import { eventBusSwitch } from '../gameState.js';

export interface Droppeds {
    id: number;
    type: number;
    x: number;
    y: number;
    vsp: number;    // 垂直速度
    hsp: number;    // 水平速度
    width: number;
    height: number;
    timer: number;  // 计时器，达到阈值后才允许拾取
}

let nextDropId: number = 1;

function newDroppeds(
    type: number,
    x: number,
    y: number,
    id: number = -1
): Droppeds {
    return {
        id: id >= 0 ? id : nextDropId++,
        type: type,
        x: x, y: y,
        width: 32, height: 32,
        vsp: getRandomInt(-5, -3),
        hsp: getRandomInt(-3, 3),
        timer: 0,
    };
}

/** 客户端实体代理用：沿用主机分配的 id，不参与本地物理。 */
export function newNetDrop(
    id: number,
    type: number,
    x: number,
    y: number
): Droppeds {
    const drop: Droppeds = newDroppeds(type, x, y, id);
    drop.vsp = 0;
    drop.hsp = 0;
    return drop;
}

export const dropArray: Droppeds[] = [];
let look_range = 32; // 渲染范围 单位：格

/** 主机与世界里的所有玩家（含远端），掉落物归属与清理都按他们计算。 */
export function allPlayers(): Players[] {
    const players: Players[] = [player];
    for (const remote of remotePlayers.values()) {
        players.push(remote);
    }
    return players;
}

function withinLookRange(x: number, y: number): boolean {
    for (const p of allPlayers()) {
        if (Math.abs(x - p.x) < look_range * 64 && Math.abs(y - p.y) < look_range * 64) {
            return true;
        }
    }
    return false;
}

export function createDrop(type: number, x: number, y: number) {
    if (type !== -1) {
        const newDrop = newDroppeds(type, x, y);
        dropArray.push(newDrop);
    }

    for (let i = 0; i < dropArray.length; i++) { // 删除所有玩家都看不到的掉落物
        if (!withinLookRange(dropArray[i].x, dropArray[i].y)) {
            dropArray.splice(i, 1);
            i--;
        }
    }
}

export function lookDrops(targetBlock: number, toolItem: number = inventory.items[widgets.select].item): number { //返回对应方块掉落物的类型
    let dropObj: number = targetBlock;
    const isTakingPickaxe: boolean = (
        toolItem === idOfItem.wooden_pickaxe ||
        toolItem === idOfItem.stone_pickaxe ||
        toolItem === idOfItem.iron_pickaxe
    );

    switch (targetBlock) {
        case idOfBlock.invicon_grass: case idOfBlock.glass: dropObj = idOfBlock.air; break;
        case idOfBlock.grass: case idOfBlock.snowGrass: dropObj = idOfBlock.dirt; break;
        case idOfBlock.stone: case idOfBlock.cobblestone:
            if (isTakingPickaxe) {dropObj = idOfBlock.cobblestone;}
            else {dropObj = idOfBlock.air;}
            break;
        case idOfBlock.leaves: if (getRandomInt(0, 1) === 0) {dropObj = idOfBlock.air;} else {dropObj = idOfItem.apple;} break;
        case idOfBlock.sandstone: if (!isTakingPickaxe) {dropObj = idOfBlock.air;} break;
        case idOfBlock.iron_ore: if (!isTakingPickaxe) {dropObj = idOfBlock.air;} else {dropObj = idOfItem.raw_iron;} break;
        case idOfBlock.coal_ore: if (!isTakingPickaxe) {dropObj = idOfBlock.air;} else {dropObj = idOfItem.coal;} break;
        case idOfBlock.deadBush: if (getRandomInt(0, 2) === 0) {dropObj = idOfItem.stick;} else {dropObj = idOfBlock.air;} break;
        case idOfBlock.oak_door_bottom: case idOfBlock.oak_door_top: case idOfBlock.oak_door_bottom_open: case idOfBlock.oak_door_top_open: dropObj = idOfItem.oak_door; break;
        case idOfBlock.torch: dropObj = idOfItem.torch; break;
    }
    return dropObj;
}

function applyNormalPhysics(drop: Droppeds, delta: number) { // 普通物理运动（重力、水平阻力、碰撞）
    const GRAVITY: number = 0.5;
    drop.vsp += GRAVITY * delta; //应用重力

    if (drop.vsp !== 0) { // 垂直移动（逐像素碰撞）
        const step = Math.abs(drop.vsp);
        for (let a = 0; a < step; a++) {
            const sign: number = drop.vsp > 0 ? 1 : -1;
            const nextY: number = drop.y + sign;
            if (!place_meeting(drop.x + drop.width, nextY + (sign > 0 ? drop.height : 0))) {
                drop.y = nextY;
            } else {
                drop.vsp = 0;
                if (sign > 0) drop.hsp = 0;  // 落地时停止水平移动
                break;
            }
        }
    }

    if (drop.hsp !== 0) { // 水平移动（仅当尚未落地时，即仍有水平速度）
        const step: number = Math.abs(drop.hsp);
        for (let a = 0; a < step; a++) {
            const sign: number = drop.hsp > 0 ? 1 : -1;
            const nextX: number = drop.x + sign;
            if (!place_meeting(nextX + drop.width, drop.y + drop.height)) {
                drop.x = nextX;
            } else {
                drop.hsp = 0;
                break;
            }
        }
    }
}

type DropPickupListener = (playerId: string, item: number) => void;
let dropPickupListener: DropPickupListener | null = null;

/** 主机替远端玩家拾取时通知网络层；主机玩家自己的拾取仍直接进本地背包。 */
export function setDropPickupListener(listener: DropPickupListener | null): void {
    dropPickupListener = listener;
}

function nearestPlayer(drop: Droppeds): Players | null {
    let best: Players | null = null;
    let bestDistSq: number = Infinity;
    for (const p of allPlayers()) {
        const dx: number = p.x + p.width / 2 - (drop.x + drop.width / 2);
        const dy: number = p.y + p.height / 2 - (drop.y + drop.height / 2);
        const distSq: number = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = p;
        }
    }
    return best;
}

function collectDrop(drop: Droppeds, target: Players): void {
    if (target === player) {
        pickupObj(drop.type);
    } else if (dropPickupListener !== null) {
        dropPickupListener(target.id, drop.type);
    }
}

export function dropsX(delta: number) {
    const MAGNET_DIST: number = 200; // 触发吸引的距离（像素）
    const PICKUP_DELAY_FRAMES: number = 64; // 延迟帧数，期间不可吸引和拾取

    for (let i = 0; i < dropArray.length; i++) {
        const drop: Droppeds = dropArray[i];
        drop.timer += delta;  // 每帧增加计时

        if (drop.timer < PICKUP_DELAY_FRAMES) { // 延迟未结束：只进行普通物理运动，不吸引也不拾取
            applyNormalPhysics(drop, delta);
            continue;
        }

        const target: Players | null = nearestPlayer(drop);
        if (target === null) {
            applyNormalPhysics(drop, delta);
            continue;
        }

        // 延迟已过，可被最近的玩家吸引和拾取
        const targetCenterX: number = target.x + target.width / 2;
        const targetCenterY: number = target.y + target.height / 2;
        const MAGNET_SPEED: number = 4 + 1024 / Math.max(1, distance(drop.x, drop.y, target.x, target.y));
        const dropCenterX: number = drop.x + drop.width / 2;
        const dropCenterY: number = drop.y + drop.height / 2;

        const dx: number = targetCenterX - dropCenterX;
        const dy: number = targetCenterY - dropCenterY;
        const distSq: number = dx * dx + dy * dy;

        if (distSq < MAGNET_DIST * MAGNET_DIST) { // 玩家接近时主动靠近
            let len: number = Math.sqrt(distSq); // 计算移动方向（归一化后乘以磁吸速度）
            if (len < 0.01) {len = 1;}
            let moveX: number = (dx / len) * MAGNET_SPEED * delta;
            let moveY: number = (dy / len) * MAGNET_SPEED * delta;

            let stepX: number = Math.abs(moveX); // 水平移动
            for (let a = 0; a < stepX; a++) {
                const sign: number = moveX > 0 ? 1 : -1;
                const nextX: number = drop.x + sign;
                if (!place_meeting(nextX + drop.width, drop.y + drop.height)) {
                    drop.x = nextX;
                } else {
                    moveX = 0;
                    break;
                }
            }

            let stepY: number = Math.abs(moveY); // 垂直移动
            for (let a = 0; a < stepY; a++) {
                const sign: number = moveY > 0 ? 1 : -1;
                const nextY: number = drop.y + sign;
                if (!place_meeting(drop.x + drop.width, nextY + (sign > 0 ? drop.height : 0))) {
                    drop.y = nextY;
                } else {
                    moveY = 0;
                    break;
                }
            }

            if (point_coll_rect(drop.x, drop.y, target.x, target.y, target.width, target.height) ||
                point_coll_rect(drop.x + drop.width, drop.y, target.x, target.y, target.width, target.height) ||
                point_coll_rect(drop.x, drop.y + drop.height, target.x, target.y, target.width, target.height) ||
                point_coll_rect(drop.x + drop.width, drop.y + drop.height, target.x, target.y, target.width, target.height)
            ) { // 如果掉落物与目标玩家矩形重叠则拾取
                collectDrop(drop, target);
                dropArray.splice(i, 1);
                i--; // 调整索引，因为数组长度改变
                eventBusSwitch.itemPickup++;
                continue;
            }

            drop.hsp = 0;
            drop.vsp = 0;
        } else {
            applyNormalPhysics(drop, delta);
        }
    }
}

export function loseItem(): void { // 丢弃物品
    if (inventory.items[widgets.select].num >= 1) {
        inventory.items[widgets.select].num -= 1;
        createDrop(inventory.items[widgets.select].item, player.x + player.width/2 + player.face*32, player.y);
        if (inventory.items[widgets.select].num <= 0) {
            inventory.items[widgets.select] = new Slots(-1, 0);
        }
    }
}
