// clientEntities.ts
// 客户端实体代理：把主机下发的动物/掉落物/实体方块状态应用到本地数组，
// 只做插值与渲染，不运行 spawn/AI/拾取等模拟。
import { apioxNet } from '../../../apiox/net.js';
import { animalArray, newAnimal } from '../../animals/animalIds.js';
import type { Animal } from '../../animals/animalIds.js';
import { dropArray, newNetDrop } from '../../dropped/droppedItem.js';
import type { Droppeds } from '../../dropped/droppedItem.js';
import { entityBlock_array, newEntityBlock } from '../../nature/entityBlock.js';
import type { EntityBlock } from '../../nature/entityBlock.js';
import { createBreakBurst } from '../../particle.js';
import { getSessionId } from '../../multiplayer/session.js';
import { eventBusSwitch } from '../../gameState.js';
import { chunk } from '../../world.js';
import type {
    BreakFxNet,
    EntitiesStateMessage,
    LanAnimalNetState,
    LanDropNetState,
    LanEntityBlockNetState,
    LanEvent,
} from '../../../../shared/netProtocol.js';

const INTERPOLATION_RATE: number = 0.5;

let active: boolean = false;
let offEvents: (() => void) | null = null;
const animalTargets: Map<number, { x: number; y: number }> = new Map();
const dropTargets: Map<number, { x: number; y: number }> = new Map();
const entityBlockTargets: Map<number, { x: number; y: number }> = new Map();

function applyAnimals(states: LanAnimalNetState[]): void {
    const seen: Set<number> = new Set();
    for (const state of states) {
        if (!Number.isFinite(state.id)) {continue;}
        seen.add(state.id);

        let animal: Animal | undefined = animalArray.find(
            (candidate: Animal): boolean => candidate.id === state.id
        );
        if (animal === undefined) {
            animal = newAnimal(state.type, state.x, state.y, state.hp, state.id);
            animalArray.push(animal);
        }

        animal.hp = state.hp;
        animal.dir = state.dir;
        animal.legrad = state.legRad;
        animal.flashFrames = state.flashFrames;
        animal.isDying = state.isDying;
        animal.dierad = state.dierad;
        animalTargets.set(state.id, { x: state.x, y: state.y });
    }

    for (let i = animalArray.length - 1; i >= 0; i--) {
        if (!seen.has(animalArray[i].id)) {animalArray.splice(i, 1);}
    }
}

function applyDrops(states: LanDropNetState[]): void {
    const seen: Set<number> = new Set();
    for (const state of states) {
        if (!Number.isFinite(state.id)) {continue;}
        seen.add(state.id);

        let drop: Droppeds | undefined = dropArray.find(
            (candidate: Droppeds): boolean => candidate.id === state.id
        );
        if (drop === undefined) {
            drop = newNetDrop(state.id, state.type, state.x, state.y);
            dropArray.push(drop);
        }
        dropTargets.set(state.id, { x: state.x, y: state.y });
    }

    for (let i = dropArray.length - 1; i >= 0; i--) {
        if (!seen.has(dropArray[i].id)) {dropArray.splice(i, 1);}
    }
}

function applyEntityBlocks(states: LanEntityBlockNetState[]): void {
    const seen: Set<number> = new Set();
    for (const state of states) {
        if (!Number.isFinite(state.syncId)) {continue;}
        seen.add(state.syncId);

        let block: EntityBlock | undefined = entityBlock_array.find(
            (candidate: EntityBlock): boolean => candidate.syncId === state.syncId
        );
        if (block === undefined) {
            block = newEntityBlock(state.blockId, state.worldX, state.worldY, state.syncId);
            entityBlock_array.push(block);
        }
        block.world_x = state.worldX;
        block.world_y = state.worldY;
        entityBlockTargets.set(state.syncId, { x: state.x, y: state.y });
    }

    for (let i = entityBlock_array.length - 1; i >= 0; i--) {
        if (!seen.has(entityBlock_array[i].syncId)) {entityBlock_array.splice(i, 1);}
    }
}

function applyBreakFx(states: BreakFxNet[]): void {
    const ownId: string | null = getSessionId();
    for (const fx of states) {
        if (fx.actor === ownId) {continue;} // 自己破坏时本地已经生成过一套粒子
        createBreakBurst(fx.type, fx.x, fx.y);
        eventBusSwitch.blockBreak.push(fx.type);
    }
}

function applyEntities(message: EntitiesStateMessage): void {
    applyAnimals(message.animals);
    applyDrops(message.drops);
    applyEntityBlocks(message.entityBlocks);
    applyBreakFx(message.breakFx);
}

function shiftTargets(columns: number): void {
    const offset: number = columns * 64;
    for (const target of animalTargets.values()) {target.x += offset;}
    for (const target of dropTargets.values()) {target.x += offset;}
    for (const target of entityBlockTargets.values()) {target.x += offset;}
}

function handleEvent(event: LanEvent): void {
    if (event.type === 'entities:state') {
        applyEntities(event.data);
        return;
    }
    if (event.type === 'world:chunk' && !event.data.behind) {
        // 主机先平移世界和数组（clientNet 已调用 offsetElements），这里同步插值目标
        shiftTargets(chunk.width);
    }
}

export function clientEntitiesTick(delta: number): void {
    if (!active) {return;}
    const t: number = Math.min(1, Math.max(0, delta * INTERPOLATION_RATE));

    for (const animal of animalArray) {
        const target = animalTargets.get(animal.id);
        if (target === undefined) {continue;}
        animal.x += (target.x - animal.x) * t;
        animal.y += (target.y - animal.y) * t;
    }

    for (const drop of dropArray) {
        const target = dropTargets.get(drop.id);
        if (target === undefined) {continue;}
        drop.x += (target.x - drop.x) * t;
        drop.y += (target.y - drop.y) * t;
    }

    for (const block of entityBlock_array) {
        const target = entityBlockTargets.get(block.syncId);
        if (target === undefined) {continue;}
        block.x += (target.x - block.x) * t;
        block.y += (target.y - block.y) * t;
    }
}

export function startClientEntities(): void {
    if (active) {return;}
    active = true;

    animalArray.length = 0;
    dropArray.length = 0;
    entityBlock_array.length = 0;
    animalTargets.clear();
    dropTargets.clear();
    entityBlockTargets.clear();

    offEvents = apioxNet.onEvent(handleEvent, false);
}

export function stopClientEntities(): void {
    if (!active) {return;}
    active = false;
    if (offEvents !== null) {
        offEvents();
        offEvents = null;
    }
    animalTargets.clear();
    dropTargets.clear();
    entityBlockTargets.clear();
}
