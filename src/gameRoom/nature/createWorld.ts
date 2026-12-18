import { world_height, pushChunkToWorld, chunk, loadWorld, sealevel, loadPalette, resetPalette, migrateWorldToPalette, getBlockState, registerBlockState, newBlockState } from "../world.js";
import { getRandomInt } from "../../constants/utils.js";
import { initPlayerPosition, player, remotePlayers } from "../player.js";
import { idOfBlock } from "./blockMecha/blocks.js";
import { readingWorld, coverWhenSave } from "../gameState.js";
import { notNullUndefined } from "../../constants/utils.js";
import { resumeWaterFlow } from "./blockMecha/bmFunction.js";
import { isClient } from "../multiplayer/session.js";

// 温度类型常量
export const TEMP = {
    HOT: 1, NORMAL: 0, COLD: -1,
    NOISE_SCALE: 0.008, // 温度变化频率（越小越平缓，形成较大气候带）
    OCTAVES: 3, // 分形层数
    PERSISTENCE: 0.5,
    LACUNARITY: 2.0,
    // 温度阈值（使常温区域占比约 60%）
    HOT_THRESHOLD: 0.25, // >为HOT
    COLD_THRESHOLD: -0.25, // <为COLD
}

export let lowest_point: number = 0; // 地形最低点的纵坐标

// 佩林噪声
class PerlinNoise {
    seed: number;
    gradient: number | null; // 梯度表
    random!: () => number; // 在 init() 中赋值

    constructor(seed = Math.random()) {
        this.seed = seed;
        this.gradient = null;
        this.init();
    }

    init(): void { // 初始化随机梯度
        let r: number = (this.seed * 43758.5453) % 1; // 使用种子生成一个随机数序列
        this.random = (): number => {
            r = (r * 43758.5453) % 1;
            return r;
        };
    }

    lerp(a: number, b: number, t: number): number { // 线性插值
        return a + t * (b - a);
    }

    fade(t: number): number { // 平滑函数
        return t * t * t * (t * (t * 6 - 15) + 10);
    }

    noise(x: number): number { // 一维佩林噪声，输入 x，输出范围约 [-1, 1]
        const x0: number = Math.floor(x);
        const x1: number = x0 + 1;
        const tx: number = x - x0;
        const u: number = this.fade(tx);

        const v0: number = this.randomGradient(x0);
        const v1: number = this.randomGradient(x1);

        return this.lerp(v0, v1, u);
    }

    randomGradient(i: number): number { // 根据整数坐标生成随机梯度（-1 到 1 之间的随机数）
        const val: number = Math.sin(i * 12.9898 + this.seed * 43758.5453) * 43758.5453;
        return (val - Math.floor(val)) * 2 - 1; // 映射到 [-1, 1]
    }

    fbm(
        x: number,
        octaves: number = 4,
        persistence: number = 0.5,
        lacunarity: number = 2.0
    ): number { // 分形噪声（叠加多个频率）
        let value: number = 0;
        let amplitude: number = 1;
        let frequency: number = 1;
        let maxAmp: number = 0;
        for (let i = 0; i < octaves; i++) {
            value += this.noise(x * frequency) * amplitude;
            maxAmp += amplitude;
            amplitude *= persistence;
            frequency *= lacunarity;
        }
        return value / maxAmp; // 归一化到约 [-1, 1]
    }

    private dotGridGradient(
        ix: number,
        iy: number,
        x: number,
        y: number
    ): number { // 二维噪声
        let angle: number = Math.sin(ix * 12.9898 + iy * 78.233 + this.seed * 43758.5453) * 43758.5453;
        angle = angle - Math.floor(angle);
        angle = angle * 2 * Math.PI;
        const gx: number = Math.cos(angle);
        const gy: number = Math.sin(angle);
        const dx: number = x - ix;
        const dy: number = y - iy;
        return dx * gx + dy * gy;
    }

    noise2D(x: number, y: number): number { // 二维佩林噪声，输入 (x, y)，输出范围约 [-1, 1]
        const x0: number = Math.floor(x);
        const x1: number = x0 + 1;
        const y0: number = Math.floor(y);
        const y1: number = y0 + 1;

        const tx: number = x - x0;
        const ty: number = y - y0;

        const u: number = this.fade(tx);
        const v: number = this.fade(ty);

        const n00: number = this.dotGridGradient(x0, y0, x, y);
        const n10: number = this.dotGridGradient(x1, y0, x, y);
        const n01: number = this.dotGridGradient(x0, y1, x, y);
        const n11: number = this.dotGridGradient(x1, y1, x, y);

        const nx0: number = this.lerp(n00, n10, u);
        const nx1: number = this.lerp(n01, n11, u);
        return this.lerp(nx0, nx1, v);
    }

    fbm2D(
        x: number,
        y: number,
        octaves: number = 4,
        persistence: number = 0.5,
        lacunarity: number = 2.0
    ): number { // 二维分形噪声（FBM）
        let value: number = 0;
        let amplitude: number = 1;
        let frequency: number = 1;
        let maxAmp: number = 0;
        for (let i = 0; i < octaves; i++) {
            value += this.noise2D(x * frequency, y * frequency) * amplitude;
            maxAmp += amplitude;
            amplitude *= persistence;
            frequency *= lacunarity;
        }
        return value / maxAmp; // 范围约 [-1, 1]
    }
}

// 创建噪声对象
export const seed: number = (coverWhenSave && notNullUndefined(readingWorld) && notNullUndefined(readingWorld.seed) && !Number.isNaN(readingWorld.seed)) ? readingWorld.seed : Math.random();
const terrainNoise = new PerlinNoise(seed);
const stoneNoise = new PerlinNoise(seed + 1); // 不同种子
const temperatureNoise = new PerlinNoise(seed + 2); // 温度噪声，不同种子

const caveNoise2D = new PerlinNoise(seed + 3); // 专门用于洞穴的二维噪声
const ironNoise2D = new PerlinNoise(seed + 4);
const coalNoise2D = new PerlinNoise(seed + 5);
const andesiteNoise2D = new PerlinNoise(seed + 6); // 安山岩
const dioriteNoise2D = new PerlinNoise(seed + 7); // 闪长岩
const graniteNoise2D = new PerlinNoise(seed + 8); // 花岗岩

// 根据 X 坐标和温度噪声实例获取温度类型
function getTemperatureFromNoise(x: number, tempNoise: PerlinNoise): number {
    let noiseVal: number = tempNoise.fbm(x * TEMP.NOISE_SCALE, TEMP.OCTAVES, TEMP.PERSISTENCE, TEMP.LACUNARITY);
    if (noiseVal > TEMP.HOT_THRESHOLD) {
        return TEMP.HOT;
    } else if (noiseVal < TEMP.COLD_THRESHOLD) {
        return TEMP.COLD;
    } else {
        return TEMP.NORMAL;
    }
}

// 读取世界坐标 X 处的温度类型
export function getTemperatureAt(worldX: number): number {
    return getTemperatureFromNoise(worldX, temperatureNoise);
}

// 读取临时区块数组的方块类型 id
function typeOf(worlding: number[][], x: number, y: number): number {
    return getBlockState(worlding[y][x]).type;
}

function createChunk(startX: number, behind: boolean): void { // startX:当前区块在世界中的起始 X 坐标
    let worlding: number[][] = [];
    const sealevel: number = Math.round(world_height / 2);

    const indexOf: Map<number, number> = new Map();
    const toIndex: (id: number) => number = (id: number) => {
        let idx: number | undefined = indexOf.get(id);
        if (idx === undefined) {
            idx = registerBlockState(newBlockState(id));
            indexOf.set(id, idx);
        }
        return idx;
    };

    // 温度预生成
    let tempTypes: number[] = new Array(chunk.width);
    for (let x = 0; x < chunk.width; x++) {
        const globalX: number = startX + x;
        tempTypes[x] = getTemperatureFromNoise(globalX, temperatureNoise);
    }

    let terrain_grass: number[] = [];
    let terrain_stone: number[] = [];

    const scale: number = 0.05;
    const amplitude: number = 20;
    const stoneOffset: number = 4;
    const stoneVariation: number = 3;

    // 地形高度
    for (let x = 0; x < chunk.width; x++) {
        const globalX: number = startX + x;

        let noiseVal: number = terrainNoise.fbm(globalX * scale, 4, 0.5, 2.0);
        let grassHeight: number = sealevel + Math.floor(noiseVal * amplitude);
        grassHeight = Math.min(world_height - 3, Math.max(1, grassHeight));
        if (grassHeight > lowest_point) {lowest_point = grassHeight;} //设置最低点

        let stoneNoiseVal: number = stoneNoise.fbm(globalX * scale * 1.5, 3);
        let stoneHeight: number = grassHeight + stoneOffset + Math.floor(stoneNoiseVal * stoneVariation);
        stoneHeight = Math.min(world_height - 1, Math.max(grassHeight + 1, stoneHeight));

        terrain_grass.push(grassHeight);
        terrain_stone.push(stoneHeight);
    }

    // 填充方块
    for (let y = 0; y < world_height; y++) {
        let worldLine: number[] = [];
        for (let x = 0; x < chunk.width; x++) {
            const globalX: number = startX + x;
            let g: number = terrain_grass[x];
            let s: number = terrain_stone[x];
            let temp: number = getTemperatureFromNoise(globalX, temperatureNoise);

            //根据温度选择方块
            let surfaceBlock, dirtBlock, stoneBlock;
            switch (temp) {
                case TEMP.HOT:
                    surfaceBlock = idOfBlock.sand;
                    dirtBlock = idOfBlock.sand;
                    stoneBlock = idOfBlock.stone;
                    break;
                case TEMP.COLD:
                    surfaceBlock = idOfBlock.snowGrass;
                    dirtBlock = idOfBlock.dirt;
                    stoneBlock = idOfBlock.stone;
                    break;
                default:
                    surfaceBlock = idOfBlock.grass;
                    dirtBlock = idOfBlock.dirt;
                    stoneBlock = idOfBlock.stone;
                    break;
            }

            const surfaceIndex: number = registerBlockState(newBlockState(surfaceBlock, surfaceBlock));
            const dirtIndex: number = registerBlockState(newBlockState(dirtBlock, dirtBlock));
            const stoneIndex: number = registerBlockState(newBlockState(stoneBlock, stoneBlock));

            if (y === g) {
                if (y > sealevel + 1) {
                    worldLine.push(dirtIndex);
                } else {
                    worldLine.push(surfaceIndex);
                }
            } else if (y > g && y <= s) {
                if (temp === 1 && y >= g + getRandomInt(3, 4)) {
                    const sandstoneIndex: number = registerBlockState(newBlockState(idOfBlock.sandstone, idOfBlock.sandstone));
                    worldLine.push(sandstoneIndex);
                } else {
                    worldLine.push(dirtIndex);
                }
            } else if (y > s) {
                worldLine.push(stoneIndex);
            } else {
                if (y > sealevel) {
                    worldLine.push(toIndex(idOfBlock.water));
                } else {
                    worldLine.push(toIndex(idOfBlock.air));
                }
            }
        }
        worlding.push(worldLine);
    }

    // 生成树、杂草、仙人掌等
    generateTrees(worlding, toIndex);
    generateWeeds(worlding, toIndex);
    generateCacti(worlding, toIndex);

    // 洞穴生成（在填充方块之后执行）
    for (let y = 0; y < world_height; y++) {
        for (let x = 0; x < chunk.width; x++) {
            const globalX: number = startX + x;
            if (typeOf(worlding, x, y) !== idOfBlock.stone) {continue;}

            const stoneTop: number = terrain_stone[x];
            if (y < stoneTop + 4 || y > world_height - 10) {continue;} // 垂直范围

            const noiseVal: number = caveNoise2D.fbm2D(
                globalX * 0.025, // 横向频率（控制洞穴水平间隔）
                y * 0.025, // 纵向频率（控制洞穴垂直分层）
                3,
                0.5,
                2.0
            );
            const secondary: number = caveNoise2D.fbm2D( // 增加一个次要噪声来添加不规则度
                globalX * 0.08,
                y * 0.06,
                2,
                0.5,
                2.0
            );
            const combined: number = noiseVal * 0.7 + secondary * 0.3;

            function getFbm2D(noiseObj: PerlinNoise): number {
                return noiseObj.fbm2D(globalX * 0.07, y * 0.07, 2, 0.5, 2.0);
            }

            const ore_combined = {
                iron: getFbm2D(ironNoise2D),
                coal: getFbm2D(coalNoise2D),
            };
            const rock_combined = { // 安山岩、闪长岩、花岗岩（优先级高于矿石，后赋值覆盖矿石）
                andesite: getFbm2D(andesiteNoise2D),
                diorite: getFbm2D(dioriteNoise2D),
                granite: getFbm2D(graniteNoise2D),
            };
            const threshold = { // 阈值 控制洞穴密度
                cave: -0.12, iron: 0.36, coal: 0.32,
                andesite: 0.34, diorite: 0.34, granite: 0.34,
            }

            const coalOre: number = registerBlockState(newBlockState(idOfBlock.coal_ore, idOfBlock.stone));
            const ironOre: number = registerBlockState(newBlockState(idOfBlock.iron_ore, idOfBlock.stone));
            const andesite: number = registerBlockState(newBlockState(idOfBlock.andesite, idOfBlock.stone));
            const diorite: number = registerBlockState(newBlockState(idOfBlock.diorite, idOfBlock.stone));
            const granite: number = registerBlockState(newBlockState(idOfBlock.granite, idOfBlock.stone));

            if (Math.abs(ore_combined.coal) > threshold.coal) {worlding[y][x] = coalOre;}
            if (Math.abs(ore_combined.iron) > threshold.iron) {worlding[y][x] = ironOre;}
            if (Math.abs(rock_combined.andesite) > threshold.andesite) {worlding[y][x] = andesite;}
            if (Math.abs(rock_combined.diorite) > threshold.diorite) {worlding[y][x] = diorite;}
            if (Math.abs(rock_combined.granite) > threshold.granite) {worlding[y][x] = granite;}
            if (combined < threshold.cave) {worlding[y][x] = toIndex(idOfBlock.stone_dark);}
        }
    }

    for (let b = 0; b < worlding[0].length; b++) {
        worlding[worlding.length - 1][b] = toIndex(idOfBlock.bedrock);
    }

    // 将当前区块追加到全局世界末尾
    pushChunkToWorld(worlding, behind);
    chunk.num++;
    if (!behind) {chunk.left_number++;}
    chunk.start_x = chunk.num * chunk.width;
}

// 生成树
function generateTrees(worlding: number[][], toIndex: (id: number) => number): void {
    const oak_x: number[] = [];
    for (let a = 0; a < chunk.width / 20; a++) {
        oak_x.push(getRandomInt(4, chunk.width - 4));
    }
    for (let i = 0; i < oak_x.length; i++) {
        const oak_height: number = getRandomInt(5, 7);
        const leaves_height: number = getRandomInt(3, 4);

        let x: number = oak_x[i];
        let y: number = 0;

        while (y < world_height && typeOf(worlding, x, y) === idOfBlock.air) {y++;}
        if (y < world_height && (typeOf(worlding, x, y) === idOfBlock.grass || typeOf(worlding, x, y) === idOfBlock.snowGrass)) { // 确保是草
            worlding[y][x] = registerBlockState(newBlockState(idOfBlock.dirt, idOfBlock.dirt)); // 将草换成泥
            for (let k = 0; k < oak_height; k++) {
                y--;
                if (y >= 0) {worlding[y][x] = toIndex(idOfBlock.oak);} // 橡木
            }

            // 树叶
            x--; y--;
            for (let i = 0; i < 3; i++) {
                for (let n = 0; n < leaves_height; n++) {
                    if (y >= 0 && x >= 0 && x < chunk.width && typeOf(worlding, x, y) === idOfBlock.air) {
                        worlding[y][x] = toIndex(idOfBlock.leaves); // 树叶
                    }
                    y++;
                }
                y -= leaves_height;
                x++;
            }
        }
    }
}

// 生成杂草
function generateWeeds(worlding: number[][], toIndex: (id: number) => number): void {
    const inviconGrass_x: number[] = [];
    for (let c = 0; c < chunk.width / 3; c++) {
        inviconGrass_x.push(getRandomInt(0, chunk.width - 1));
    }
    for (let c = 0; c < inviconGrass_x.length; c++) {
        const x: number = inviconGrass_x[c];
        let y: number = 0;
        while (y < world_height && typeOf(worlding, x, y) === idOfBlock.air) {y++;}
        switch (typeOf(worlding, x, y)) {
            case idOfBlock.grass: worlding[y - 1][x] = toIndex(idOfBlock.invicon_grass); break;
            case idOfBlock.sand: worlding[y - 1][x] = toIndex(idOfBlock.deadBush); break;
        }
    }
}

// 生成仙人掌
function generateCacti(worlding: number[][], toIndex: (id: number) => number): void {
    const cactus_x: number[] = [];
    for (let c = 0; c < chunk.width / 16; c++) {
        cactus_x.push(getRandomInt(0, chunk.width - 1));
    }
    for (let c = 0; c < cactus_x.length; c++) {
        const x: number = cactus_x[c];
        let y: number = 0;
        while (y < world_height && typeOf(worlding, x, y) === idOfBlock.air) {y++;}
        if (typeOf(worlding, x, y) !== idOfBlock.sand) {continue;}

        let cactus_height: number = getRandomInt(1, 3);
        while (cactus_height > 0 && y - cactus_height >= 0) {
            worlding[y - cactus_height][x] = toIndex(idOfBlock.cactus);
            cactus_height--;
        }
    }
}

export function createChunkAnyTime(): boolean | null {
    let minX: number = player.x;
    let maxX: number = player.x;
    for (const remote of remotePlayers.values()) {
        if (remote.x < minX) {minX = remote.x;}
        if (remote.x > maxX) {maxX = remote.x;}
    }

    if (minX - chunk.lookRange * 64 <= 0) {
        createChunk(-chunk.width * (chunk.left_number + 1), false);
        return false;
    } else if (maxX + chunk.lookRange * 64 >= chunk.num * chunk.width * 64) {
        createChunk(chunk.start_x, true);
        return true;
    }
    return null;
}

function main(): void {
    if (coverWhenSave && notNullUndefined(readingWorld)) { // 读取存档的 lowest_point
        if ((!Number.isNaN(readingWorld.lowest_point)) && notNullUndefined(readingWorld.lowest_point)) {
            lowest_point = readingWorld.lowest_point;
            console.log('read the variable lowest_point ok');
        } else {
            lowest_point = sealevel - 16;
            console.log('cannot read the variable lowest_point');
        }
    }

    if (!coverWhenSave) { // 读取存档的世界数组
        resetPalette();
        for (let i = 0; i < 8; i++) {
            createChunk(chunk.start_x, true);
        }
        initPlayerPosition(player);
    } else if (notNullUndefined(readingWorld)) { // coverWhenSave 为真时存档必定就绪
        loadWorld(readingWorld.world);

        if (notNullUndefined(readingWorld.palette) && readingWorld.palette.length > 0) {
            loadPalette(readingWorld.palette); // 载入存档自带的调色板；旧存档没有该字段时按方块类型 id 迁移为索引
        } else {
            migrateWorldToPalette();
        }
        chunk.num = readingWorld.world[0].length / chunk.width; // 更新区块状态以匹配加载的世界尺寸，防止 createChunkAnyTime 在错误位置生成新区块
        chunk.start_x = chunk.num * chunk.width; // 恢复左侧区块计数，保证向左生成新区块时噪声坐标与存档地形连续

        if (notNullUndefined(readingWorld.left_number) && !Number.isNaN(readingWorld.left_number)) {
            chunk.left_number = readingWorld.left_number;
        } else {
            chunk.left_number = 0; // 旧存档没有该字段时回退为 0
        }
        if (!isClient()) {resumeWaterFlow();}
    }
}
main();
