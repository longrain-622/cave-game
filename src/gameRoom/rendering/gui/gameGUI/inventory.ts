import { room } from '../../../../constants/generic.js';
import { invenConfig, iC_hand, Slots, InventoryConfig, iC_make, iC_get, iC_clothe, iC_otherHand } from '../../../gui/gameGUI/inventoryConfig.js';
import { guiTextures, gui_isDrawing } from '../application.js';
import { inventory, widgets } from '../../../gui/gameGUI/inventory.js';
import { mouse } from '../../../input/mouseInput.js';
import { craftingResultSlot, craftingSlots } from '../../../gui/gameGUI/blockGUI/crafting.js';
import { uistate } from '../../../gui/uiState.js';
import { genericTextStyle, blockTextures } from '../../rendering.js';
import { itemTextures } from '../../items/itemTextures.js';
import { selecting, resetSlotSelection, setSelectedIndex, setCraftingSelection } from '../../../gui/gameGUI/inventory.js';
import { hitTestSlot } from '../../../gui/gameGUI/gameGuiState.js';
import { ensureGuiMounted, inventoryContainer, widgetContainer, floatContainer } from '../application.js';
import { getSkinTextures } from '../../actors/playerRender.js';
import { getLanProfile } from '../../../../user/user.js';
import * as PIXI from 'pixi.js';

// pixiJS
const invenX: number = (room.width - inventory.width) / 2;
const invenY: number = (room.height - inventory.height) / 2;

// 背包 UI 元素
// let widgetHighlight: PIXI.Sprite; //选中格子高亮（使用 widgets.png 中的选择框）
let blackBg: PIXI.Graphics;
let inventoryBg: PIXI.Sprite; // 背包背景
let widgetBg: PIXI.Sprite; // 底部物品栏背景
let widgetSelectHighlight: PIXI.Sprite; // 物品栏选中高亮（来自 widgets.png 的选择框）
let widgetSlotSprites: PIXI.Sprite[] = [];
let widgetSlotTexts: PIXI.Text[] = [];
let slotSprites: PIXI.Sprite[] = [];  // 36个槽位的图标
let slotTexts: PIXI.Text[] = []; // 36个槽位的数量文本
let craftingSlotSprites: PIXI.Sprite[] = []; // 合成网格（4个）
let craftingSlotTexts: PIXI.Text[] = [];
let craftingResultSprite: PIXI.Sprite;
let craftingResultText: PIXI.Text;
let playerPreviewContainer: PIXI.Container; // 背包中的玩家预览
let highlightGraphics: PIXI.Graphics; // 鼠标悬停高亮（通用）
let selectingSprite: PIXI.Sprite; // 鼠标拖拽物品图标
let selectingText: PIXI.Text; // 鼠标拖拽物品数量
let bookSprite: PIXI.Sprite; // 配方书按钮

export function initInventoryUI() {
    // 如果已经添加过，避免重复
    ensureGuiMounted();

    // 清空容器避免重复初始化
    inventoryContainer.removeChildren();
    widgetContainer.removeChildren();

    const widgetTex: PIXI.BaseTexture = guiTextures.widgets.baseTexture;
    const widgetBgTex: PIXI.Texture = new PIXI.Texture(widgetTex, new PIXI.Rectangle(0, 0, 190, 22));
    const widgetSelectTex: PIXI.Texture = new PIXI.Texture(widgetTex, new PIXI.Rectangle(0, 22, 24, 24));

    // 物品栏背景
    widgetBg = new PIXI.Sprite(widgetBgTex);
    widgetBg.width = widgets.width;
    widgetBg.height = widgets.height;
    widgetBg.position.set(widgets.x, widgets.y);
    widgetContainer.addChild(widgetBg);

    // 物品栏选中高亮
    widgetSelectHighlight = new PIXI.Sprite(widgetSelectTex);
    widgetSelectHighlight.width = 96;
    widgetSelectHighlight.height = 96;
    widgetSelectHighlight.position.set(widgets.x - 4 + widgets.select * 80, widgets.y - 4);
    widgetContainer.addChild(widgetSelectHighlight);

    const invenTex: PIXI.BaseTexture = guiTextures.inventory.baseTexture;
    const invenBgTex: PIXI.Texture = new PIXI.Texture(invenTex, new PIXI.Rectangle(0, 0, 176, 166));

    blackBg = new PIXI.Graphics();
    blackBg.beginFill(0x000000, 0.5);
    blackBg.drawRect(0, 0, room.width, room.height);
    blackBg.visible = true;
    inventoryContainer.addChild(blackBg);

    // 背包背景
    inventoryBg = new PIXI.Sprite(invenBgTex);
    inventoryBg.width = inventory.width;
    inventoryBg.height = inventory.height;
    inventoryBg.position.set(invenX, invenY);
    inventoryBg.visible = true;
    inventoryContainer.addChild(inventoryBg);

    // 创建底部热键栏
    for (let i = 0; i < iC_hand.cols; i++) {
        const x: number = widgets.x + 13 + i * 80 + 32 - 24;
        const y: number = widgets.y - 2 + widgets.height / 4;
        // 创建精灵并添加到 widgetContainer
        const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
        sprite.width = 48; sprite.height = 48;
        sprite.position.set(x, y);
        sprite.visible = false;
        widgetContainer.addChild(sprite);
        widgetSlotSprites.push(sprite);

        const text = new PIXI.Text('', genericTextStyle());
        text.style.fontSize = 28;
        text.anchor.set(1, 1);
        text.position.set(x + 54, y + 54);
        text.visible = false;
        widgetContainer.addChild(text);
        widgetSlotTexts.push(text);
    }

    // 创建背包内的 36 个槽位
    // 先清空 slotSprites/slotTexts（避免残留）
    slotSprites = [];
    slotTexts = [];

    const width: number = 48, height: number = 48;
    // 背包热键栏（9格，索引 0~8）
    for (let i = 0; i < iC_hand.cols; i++) {
        const x: number = invenX + iC_hand.startX + i * (iC_hand.slotWidth + iC_hand.paddingX) + 8;
        const y: number = invenY + iC_hand.startY + 8;
        const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
        sprite.width = width; sprite.height = height;
        sprite.position.set(x, y);
        sprite.visible = false;
        inventoryContainer.addChild(sprite);
        slotSprites.push(sprite);

        const text = new PIXI.Text('', genericTextStyle());
        text.style.fontSize = 28;
        text.anchor.set(1, 1);
        text.position.set(x + width + 4, y + height + 4);
        text.visible = false;
        inventoryContainer.addChild(text);
        slotTexts.push(text);
    }

    // 背包主体（27格，索引 9~35）
    for (let row = 0; row < invenConfig.rows; row++) {
        for (let col = 0; col < invenConfig.cols; col++) {
            const x: number = invenX + invenConfig.startX + col * (invenConfig.slotWidth + invenConfig.paddingX) + 8;
            const y: number = invenY + invenConfig.startY + row * (invenConfig.slotHeight + invenConfig.paddingY) + 8;
            const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
            sprite.width = width; sprite.height = height;
            sprite.position.set(x, y);
            sprite.visible = false;
            inventoryContainer.addChild(sprite);
            slotSprites.push(sprite);

            const text = new PIXI.Text('', genericTextStyle());
            text.style.fontSize = 28;
            text.anchor.set(1, 1);
            text.position.set(x + width + 4, y + height + 4);
            text.visible = false;
            inventoryContainer.addChild(text);
            slotTexts.push(text);
        }
    }

    // 合成网格（4个槽位）
    for (let i = 0; i < 4; i++) {
        const row: number = Math.floor(i / 2);
        const col: number = i % 2;
        const x: number = invenX + iC_make.startX + col * (iC_make.slotWidth + iC_make.paddingX) + 8;
        const y: number = invenY + iC_make.startY + row * (iC_make.slotHeight + iC_make.paddingY) + 8;
        const sprite: PIXI.Sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
        sprite.width = 48;
        sprite.height = 48;
        sprite.position.set(x, y);
        sprite.visible = false;
        inventoryContainer.addChild(sprite);
        craftingSlotSprites.push(sprite);

        const text: PIXI.Text = new PIXI.Text('', genericTextStyle());
        text.style.fontSize = 28;
        text.anchor.set(1, 1);
        text.position.set(x + width + 4, y + height + 4);
        text.visible = false;
        inventoryContainer.addChild(text);
        craftingSlotTexts.push(text);
    }

    // 合成输出槽
    const resX: number = invenX + iC_get.startX + 8;
    const resY: number = invenY + iC_get.startY + 8;
    craftingResultSprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    craftingResultSprite.width = 48;
    craftingResultSprite.height = 48;
    craftingResultSprite.position.set(resX, resY);
    craftingResultSprite.visible = false;
    inventoryContainer.addChild(craftingResultSprite);

    craftingResultText = new PIXI.Text('', genericTextStyle());
    craftingResultText.style.fontSize = 28;
    craftingResultText.anchor.set(1, 1);
    craftingResultText.position.set(resX + width + 4, resY + height + 4);
    craftingResultText.visible = false;
    inventoryContainer.addChild(craftingResultText);

    // 配方书按钮
    bookSprite = new PIXI.Sprite(guiTextures.inventory);
    bookSprite.texture.frame = new PIXI.Rectangle(178, 0, 20, 18);
    bookSprite.width = 80;
    bookSprite.height = 72;
    bookSprite.position.set(invenX + 428, invenY + 244);
    bookSprite.visible = false;
    inventoryContainer.addChild(bookSprite);

    // 玩家预览（用多个 Sprite 组装）：使用本地玩家当前皮肤，与世界中的人物一致
    playerPreviewContainer = new PIXI.Container();
    playerPreviewContainer.visible = false;
    const scale: number = 1.6;
    const offsetx: number = -4, offsety: number = 16;
    const baseX: number = invenX + 112 * scale + offsetx;
    const baseY: number = invenY + 28 * scale + offsety;
    const skinTextures = getSkinTextures(getLanProfile());
    const armWidth: number = skinTextures.slim ? 12 : 16;
    const armorArmWidth: number = armWidth + 4; // 盔甲层比皮肤部位宽 1 个源像素（×4 倍像素缩放）
    function createPlayerPart(tex: PIXI.Texture, dx: number, dy: number, dw: number, dh: number): PIXI.Sprite {
        // 辅助函数：创建身体部位的 Sprite
        const sprite = new PIXI.Sprite(tex);
        sprite.position.set(dx, dy);
        sprite.width = dw;
        sprite.height = dh;
        return sprite;
    }
    function createArmorPart(tex: PIXI.Texture, centerX: number, dy: number, dw: number, dh: number): PIXI.Sprite {
        // 盔甲层比皮肤宽 1 个源像素，用 center 对齐皮肤部位中心
        const sprite = new PIXI.Sprite(tex);
        sprite.anchor.set(0.5, 0);
        sprite.position.set(centerX, dy);
        sprite.width = dw;
        sprite.height = dh;
        return sprite;
    }
    // 腿在身体下层
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.leftLeg, baseX, baseY + 80 * scale, 16 * scale, 48 * scale)); //左腿
    playerPreviewContainer.addChild(createArmorPart(skinTextures.leftLegArmor, baseX + 8 * scale, baseY + 80 * scale, 20 * scale, 48 * scale)); //左腿盔甲
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.rightLeg, baseX + 16 * scale, baseY + 80 * scale, 16 * scale, 48 * scale)); //右腿
    playerPreviewContainer.addChild(createArmorPart(skinTextures.rightLegArmor, baseX + 24 * scale, baseY + 80 * scale, 20 * scale, 48 * scale)); //右腿盔甲
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.body, baseX, baseY + 32 * scale, 32 * scale, 48 * scale)); //身体
    playerPreviewContainer.addChild(createArmorPart(skinTextures.bodyArmor, baseX + 16 * scale, baseY + 32 * scale, 36 * scale, 48 * scale)); //身体盔甲
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.head, baseX, baseY, 32 * scale, 32 * scale)); //头
    playerPreviewContainer.addChild(createArmorPart(skinTextures.helmet, baseX + 16 * scale, baseY, 36 * scale, 32 * scale)); //头盔
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.leftArm, baseX - armWidth * scale, baseY + 32 * scale, armWidth * scale, 48 * scale)); //左臂
    playerPreviewContainer.addChild(createArmorPart(skinTextures.leftArmArmor, baseX - armWidth * scale / 2, baseY + 32 * scale, armorArmWidth * scale, 48 * scale)); //左臂盔甲
    playerPreviewContainer.addChild(createPlayerPart(skinTextures.rightArm, baseX + 32 * scale, baseY + 32 * scale, armWidth * scale, 48 * scale)); //右臂
    playerPreviewContainer.addChild(createArmorPart(skinTextures.rightArmArmor, baseX + 32 * scale + armWidth * scale / 2, baseY + 32 * scale, armorArmWidth * scale, 48 * scale)); //右臂盔甲
    inventoryContainer.addChild(playerPreviewContainer);

    // 高亮图形（透明矩形）
    highlightGraphics = new PIXI.Graphics();
    highlightGraphics.visible = false;
    inventoryContainer.addChild(highlightGraphics);

    // 鼠标拖拽物品
    selectingSprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    selectingSprite.width = 48;
    selectingSprite.height = 48;
    selectingSprite.visible = false;
    floatContainer.addChild(selectingSprite);

    selectingText = new PIXI.Text('', genericTextStyle());
    selectingText.style.fontSize = 28;
    selectingText.anchor.set(1, 1);
    selectingText.visible = false;
    floatContainer.addChild(selectingText);
}

// 在背包或物品栏中绘制物品的函数
// 更新单个槽位的显示（根据 Slots 对象）
function updateSlotDisplay(sprite: PIXI.Sprite, text: PIXI.Text, slot: Slots): void {
    if (!slot || slot.item === -1) {
        sprite.visible = false;
        text.visible = false;
        return;
    }
    // 获取物品纹理（块或物品）
    let tex: PIXI.Texture | null = null;
    if (slot.item < 512) { // 方块
        tex = blockTextures[slot.item] || null;
    } else { // 物品
        tex = itemTextures[slot.item] || null;
    }
    if (tex) {
        sprite.texture = tex;
        sprite.visible = true;
    } else {
        sprite.visible = false;
    }

    // 数量文本
    if (slot.num > 1) {
        text.text = String(slot.num);
        text.visible = true;
    } else {
        text.visible = false;
    }
}

// 更新所有背包槽位（36个）
function updateAllSlots(): void {
    for (let i = 0; i < inventory.items.length; i++) {
        updateSlotDisplay(slotSprites[i], slotTexts[i], inventory.items[i]);
    }
}

function updateWidgetSlots(): void {
    for (let i = 0; i < 9; i++) {
        updateSlotDisplay(widgetSlotSprites[i], widgetSlotTexts[i], inventory.items[i]);
    }
}

// 更新合成网格（4个）和输出
function updateCraftingSlots(): void {
    for (let i = 0; i < craftingSlots.length; i++) {
        updateSlotDisplay(craftingSlotSprites[i], craftingSlotTexts[i], craftingSlots[i]);
    }
    updateSlotDisplay(craftingResultSprite, craftingResultText, craftingResultSlot);
}

// 更新拖拽物品（跟随鼠标）
function updateSelectingItem(): void {
    if (selecting.item === -1) {
        selectingSprite.visible = false;
        selectingText.visible = false;
        return;
    }
    // 设置纹理（同 updateSlotDisplay）
    const sprX: number = mouse.x - selectingSprite.width / 2;
    const sprY: number = mouse.y - selectingSprite.height / 2;
    let tex = null;
    if (selecting.item < 512) {tex = blockTextures[selecting.item] || null;}
    else {tex = itemTextures[selecting.item] || null;}
    if (tex) {
        selectingSprite.texture = tex;
        selectingSprite.visible = true;
        selectingSprite.position.set(sprX, sprY);
    } else {
        selectingSprite.visible = false;
    }
    if (selecting.num > 1) {
        selectingText.text = String(selecting.num);
        selectingText.visible = true;
        selectingText.position.set(sprX + 52, sprY + 52);
    } else {
        selectingText.visible = false;
    }
}

export function drawInventory(): void {
    if (!gui_isDrawing) {return;} // 确保 GUI 图片已加载完成，否则不绘制
    if (!inventoryBg) {initInventoryUI();} // 确保 UI 元素已初始化（只执行一次）

    widgetSelectHighlight.position.set(widgets.x - 4 + widgets.select * 80, widgets.y - 4); //更新选中高亮位置（根据 widgets.select）
    updateWidgetSlots();

    if (!uistate.inventory_isOpening) {
        inventoryContainer.visible = false;
        return;
    }

    resetSlotSelection(); // 重置所有高亮状态

    // 设置容器可见性
    inventoryContainer.visible = uistate.inventory_isOpening;
    inventoryBg.visible = true; // 显示背景和固定元素
    updateAllSlots(); // 更新所有槽位
    updateCraftingSlots(); // 更新合成区域
    bookSprite.visible = true; // 配方书按钮
    playerPreviewContainer.visible = true; // 玩家预览
    highlightGraphics.visible = true; // 高亮
    updateSelectingItem(); // 拖拽物品

    // 绘制高亮
    highlightGraphics.clear();
    highlightGraphics.visible = true;
    // 检测普通背包格子
    locateHighWhite(invenConfig, invenX, invenY, highlightGraphics); // 背包主体
    locateHighWhite(iC_hand, invenX, invenY, highlightGraphics); // 背包内的热键栏
    locateHighWhite(iC_clothe, invenX, invenY, highlightGraphics);
    locateHighWhite(iC_otherHand, invenX, invenY, highlightGraphics);
    // 检测合成区域
    locateHighWhiteForCrafting(iC_make, invenX, invenY, craftingSlots, 'crafting', highlightGraphics);
    locateHighWhiteForCrafting(iC_get, invenX, invenY, [craftingResultSlot], 'result', highlightGraphics);
}

export { updateSelectingItem };

// ===== 槽位高亮 =====
// highlight.ts
// 把 GUI 的槽位命中结果绘制成白色高亮矩形，并把悬停索引写回 gui 逻辑层。

// 高亮检测（同时记录悬停槽位索引，供点击处理使用）
export function locateHighWhite(obj_IC: InventoryConfig, inven_X: number, inven_Y: number, graphics: PIXI.Graphics): void {
    const hit = hitTestSlot(mouse.x, mouse.y, obj_IC, inven_X, inven_Y);
    if (!hit) {return;}

    //绘制高亮矩形（Pixi Graphics）
    graphics.beginFill(0xffffff, 0.3);
    graphics.drawRect(hit.x, hit.y, obj_IC.slotWidth, obj_IC.slotHeight);
    graphics.endFill();
    graphics.visible = true;

    if (obj_IC.rows === 3 && obj_IC.cols === 9) {
        setSelectedIndex(9 + hit.index);
    } else if (obj_IC.rows === 1 && obj_IC.cols === 9) {
        setSelectedIndex(hit.index);
    }
}

export function locateHighWhiteForCrafting(obj_IC: InventoryConfig, invenX: number, invenY: number, slotsArray: Slots[], type: "crafting" | "result", graphics: PIXI.Graphics): void {
    const hit = hitTestSlot(mouse.x, mouse.y, obj_IC, invenX, invenY);
    if (!hit) {return;}

    if (hit.index < slotsArray.length) {
        setCraftingSelection(type, hit.index);
        // 绘制高亮
        graphics.beginFill(0xffffff, 0.3);
        graphics.drawRect(hit.x, hit.y, obj_IC.slotWidth, obj_IC.slotHeight);
        graphics.endFill();
    }
}
