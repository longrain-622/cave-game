// hostEntities.ts
// 主机约 20Hz 广播动物/掉落物/实体方块状态，并把破坏特效队列发给客户端。
// 客户端只做渲染代理，不跑这些实体的模拟。
import { apioxNet } from '../../../apiox/net.js';
import { apioxTime } from '../../../apiox/time.js';
import { animalArray } from '../../animals/animalIds.js';
import { dropArray } from '../../dropped/droppedItem.js';
import { entityBlock_array } from '../../nature/entityBlock.js';
import { drainBreakFx } from '../../multiplayer/blockActions.js';
import type { BreakFx } from '../../multiplayer/blockActions.js';
import { createBreakBurst } from '../../particle.js';
import { remotePlayers } from '../../player.js';
import { chunk } from '../../world.js';
import { HOST_PLAYER_ID } from '../../../../shared/netProtocol.js';
import type {
    BreakFxNet,
    EntitiesStateMessage,
    LanAnimalNetState,
    LanDropNetState,
    LanEntityBlockNetState,
} from '../../../../shared/netProtocol.js';

const SEND_INTERVAL_MS: number = 50;
let timer: number | null = null;

function hasPeers(): boolean {
    return remotePlayers.size > 0;
}

function buildAnimals(): LanAnimalNetState[] {
    return animalArray.map((animal): LanAnimalNetState => ({
        id: animal.id,
        type: animal.type,
        x: animal.x,
        y: animal.y,
        hp: animal.hp,
        dir: animal.dir,
        legRad: animal.legrad,
        flashFrames: animal.flashFrames,
        isDying: animal.isDying,
        dierad: animal.dierad,
    }));
}

function buildDrops(): LanDropNetState[] {
    return dropArray.map((drop): LanDropNetState => ({
        id: drop.id,
        type: drop.type,
        x: drop.x,
        y: drop.y,
    }));
}

function buildEntityBlocks(): LanEntityBlockNetState[] {
    return entityBlock_array.map((block): LanEntityBlockNetState => ({
        syncId: block.syncId,
        blockId: block.id,
        x: block.x,
        y: block.y,
        worldX: block.world_x,
        worldY: block.world_y,
    }));
}

function sendEntities(): void {
    const breakFx: BreakFx[] = drainBreakFx(); // 没有客户端时也要排空，避免队列无限增长
    if (!hasPeers()) {return;}

    // 特效入队后世界可能已向左扩展：先换算到当前坐标，再生成粒子/下发
    const shiftedFx: BreakFxNet[] = [];
    for (const fx of breakFx) {
        const shiftCells: number = (chunk.left_number - fx.leftNumber) * chunk.width;
        const x: number = Number.isFinite(shiftCells) && shiftCells >= 0 ? fx.x + shiftCells : fx.x;
        shiftedFx.push({ actor: fx.actor, x: x, y: fx.y, type: fx.type });

        // 远端玩家的破坏：主机用自己的随机数生成一套粒子，位置与客户端那套不同但效果一致
        if (fx.actor === HOST_PLAYER_ID) {continue;}
        createBreakBurst(fx.type, x, fx.y);
    }

    const message: EntitiesStateMessage = {
        type: 'entities:state',
        animals: buildAnimals(),
        drops: buildDrops(),
        entityBlocks: buildEntityBlocks(),
        breakFx: shiftedFx,
    };
    apioxNet.sendHostMessage(message);
}

export function startHostEntities(): void {
    if (timer !== null) {return;}
    drainBreakFx(); // 清掉上一局可能残留的特效
    timer = apioxTime.setInt(sendEntities, SEND_INTERVAL_MS);
}

export function stopHostEntities(): void {
    if (timer === null) {return;}
    apioxTime.clearInt(timer);
    timer = null;
    drainBreakFx();
}
