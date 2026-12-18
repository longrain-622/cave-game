// mouse.ts
// 鼠标数据与鼠标作用于世界的纯逻辑。坐标采集在 input/mouseInput.ts，
// 这里不依赖 DOM、输入事件或渲染，可在 Node 中独立运行。
import { player, playerState } from './player.js';
import { inventory, widgets } from './gui/gameGUI/inventory.js';
import { uistate } from './gui/uiState.js';
import {
    screenToCell,
    runMiningTick,
    applyBreakPlan,
    pushBreakFx,
} from './multiplayer/blockActions.js';

// 鼠标数据
export interface Mouse {
    x: number; y: number;
    world_x: number; world_y: number; // 鼠标在数组中的坐标
    can_use: boolean; // 根据与玩家的距离判断能否挖方块等
    isDown: boolean; timer: number; destory: number; // 检测挖方块用的计时器、方块被挖掘的程度
    downingButton: number; blockhardness: number; // 鼠标接触的方块的硬度
    last_world_x: number; last_world_y: number;
    last_tool: number; last_targetBlock: number;
}

export const mouse: Mouse = {
    x: 0, y: 0,
    world_x: 0, world_y: 0,
    can_use: true,
    isDown: false, timer: 0, destory: 0,
    downingButton: 0,
    blockhardness: 0,
    last_world_x: -1, last_world_y: -1,
    last_tool: -1, last_targetBlock: -1,
};

export function mouseAct(delta: number): void {
    const cell = screenToCell(player.x, player.y, player.screen_x, player.screen_y, mouse.x, mouse.y);
    mouse.world_x = cell.x;
    mouse.world_y = cell.y;

    const taking = inventory.items[widgets.select];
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

    applyBreakPlan(mining.plan, taking.item); // 掉落物 / 箱子熔炉 / 音效 / 世界写入
    pushBreakFx(player.id, mining.plan.x, mining.plan.y, mining.plan.mineType); // 主机广播给客户端各自生成粒子
}
