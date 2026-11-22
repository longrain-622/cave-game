import { getRandomInt } from '../../constants/utils.js';
import { room } from '../../constants/generic.js';
import { allPlayers } from '../dropped/droppedItem.js';

import { WorldArchive } from '../../types/worldArchive.js';
import { readingWorld, coverWhenSave } from '../gameState.js';
import { natureAnimals, newAnimal, Animal, animalArray } from './animalIds.js';
import { setAnimalList } from './boids.js';
import { animalActions, initAnimalY } from './instance/generic.js';
import { blockTypeAt, world_height } from '../world.js';
import { idOfBlock } from '../nature/blockMecha/blocks.js';

const look_range: number = 64; // 渲染的范围的一半
let timerCreateAnimal: number = 0;

// 加载存档中的动物
function loadAnimals(readingWorld: WorldArchive | null) {
    if (readingWorld) {
        let animal: Animal;

        for (let i = 0; i < readingWorld.animals.length; i++) {
            const type = readingWorld.animals[i].type;
            const x = readingWorld.animals[i].x;
            const y = readingWorld.animals[i].y;
            const hp = readingWorld.animals[i].hp;

            animal = newAnimal(type, x, y, hp);
            animalArray.push(animal);
        }
    }
}

function nearAnyPlayer(x: number, y: number): boolean { // 与主机世界里任意玩家保持范围判断：客户端玩家附近也要保留动物
    const range: number = look_range * 64;
    for (const p of allPlayers()) {
        if (Math.abs(x - p.x) < range && Math.abs(y - p.y) < range) {return true;}
    }
    return false;
}

function createAnimals(): void { // 创建实体
    let animal: Animal;

    for (let i = 0; i < animalArray.length; i++) { // 删除所有玩家都看不到的实体
        if (!nearAnyPlayer(animalArray[i].x, animalArray[i].y)) {
            animalArray.splice(i, 1);
            i--;
        }
    }

    if (getRandomInt(1, 5) === 3 && animalArray.length < 8) { // 创建新的动物对象
        const players = allPlayers();
        const anchor = players[getRandomInt(0, players.length - 1)];
        const type: number = natureAnimals[getRandomInt(0, natureAnimals.length - 1)];
        const left: number = getRandomInt(0, 1) * (room.width + 512);
        const x: number = Math.floor(anchor.x / 64 + room.width / 2 / 64 + 4) * 64 - left;

        for (let k = 0; k < world_height - 1; k++) {
            if (blockTypeAt(x, k) === idOfBlock.water) {
                return;
            }
        }

        animal = newAnimal(type, x, anchor.y);
        initAnimalY(animal);
        animalArray.push(animal);
    }
}

function main(): void {
    setAnimalList(animalArray); // 注入动物列表供 boids 使用（animalArray 引用不变，只需一次）
    if (coverWhenSave) {loadAnimals(readingWorld);}
}
main();

export function natureSpawnAnimals(delta: number): void {
    timerCreateAnimal += delta;
    if (timerCreateAnimal >= 120) {
        timerCreateAnimal = 0;
        createAnimals();
    }
}

export function animalsLoop(delta: number): void {
    animalActions(delta);

    for (let i = 0; i < animalArray.length; i++) { // 更新所有动物的闪烁帧数和攻击冷却
        if (animalArray[i].flashFrames > 0) {
            animalArray[i].flashFrames -= delta;
        }
        if (animalArray[i].attackTimer > 0) {
            animalArray[i].attackTimer -= delta;
        }
    }
}
