import { player } from "../player.js";
import { idOfItem } from './itemIds.js';
export { idOfItem };
import { Slots } from "../gui/gameGUI/inventoryConfig.js";

// 放置规则统一在 blockActions.planPlacement 中（主机校验与客户端预测共用），
// 这里只保留物品本身的使用逻辑。

export function flipDraw(id: number): boolean {
    switch (id) {
        case idOfItem.wooden_axe:
        case idOfItem.stone_axe:
        case idOfItem.iron_axe:
            return true;
        default:
            return false;
    }
}

/** 食物回复量；0 表示不是食物。主机与客户端共用同一张表。 */
export function foodHeal(item: number): number {
    switch (item) {
        case idOfItem.beef: return 3;
        case idOfItem.chicken: return 2;
        case idOfItem.mutton: return 2;
        case idOfItem.porkchop: return 3;
        case idOfItem.apple: return 4;
        default: return 0;
    }
}

export function isFoodItem(item: number): boolean {
    return foodHeal(item) > 0;
}

export function useItem(item: Slots): Slots { // 使用物品栏中的物品
    const plusHp: number = foodHeal(item.item);

    if (plusHp !== 0) {
        player.hp += plusHp;
        if (player.hp > 20) {player.hp = 20;}
        item.num--;
    }

    if (item.num <= 0) {return new Slots(-1, 0);}
    else {return item;}
}
