import * as PIXI from 'pixi.js';

import { player, remotePlayers } from '../../player.js';
import type { Players } from '../../player.js';
import { app, blockTextures } from '../rendering.js';
import { applyLightTint } from '../light.js';
import { inventory, widgets } from '../../gui/gameGUI/inventory.js';
import { uistate } from '../../gui/uiState.js';
import { idOfBlock } from '../../nature/blockMecha/blocks.js';
import { isTool } from '../../dropped/itemIds.js';
import { itemTextures } from '../items/itemTextures.js';
import { flipDraw } from '../../dropped/items.js';
import { isOnScreen } from '../../others/const.js';
import { getPlayerProfile } from '../../multiplayer/session.js';
import { getLanProfile, skinState } from '../../../user/user.js';
import type { LanPlayerProfile } from '../../../../shared/netProtocol.js';

export let can_drawPlayer: boolean = false;

/*
    default model:
        face: (8, 8) to (15, 15)
        right of head (subjective): (0, 8) to (7, 15)
        left of head (subjective): (16, 8) to (23, 15)
        behind of head: (24, 8) to (31, 15)
        front of body: (20, 20) to (27, 31)
        left of body (subjective): (28, 20) to (31, 31)
        right of body (subjective): (16, 20) to (19, 31)
        behind of body: (32, 20) to (39, 31)
        left leg (subjective): (20, 52) to (23, 63)
        right of left leg (subjective): (16, 52) to (19, 63)
        left of left leg (subjective): (24, 52) to (27, 63)
        behind of left leg (subjective): (28, 52) to (31, 63)
        left hand (subjective): (36, 52) to (39, 63)
        left of left hand (subjective): (32, 52) to (35, 63)
        right of left hand (subjective): (40, 52) to (43, 63)
        behind of left hand (subjective): (44, 52) to (47, 63)
        right leg (subjective): (4, 20) to (7, 31)
        left of right leg (subjective): (8, 20) to (11, 31)
        right of right leg (subjective): (0, 20) to (3, 31)
        behind of right leg (subjective): (12, 20) to (15, 31)
        right hand (subjective): (44, 20) to (47, 31)
        left of right hand (subjective): (48, 20) to (51, 31)
        right of right hand (subjective): (40, 20) to (43, 31)
        behind of right hand (subjective):(52, 20) to (55, 31)
    slim model:
        right hand (subjective): (44, 20) to (46, 31)
        left of right hand (subjective): (47, 20) to (50, 31)
        beind of right hand (subjective): (51, 20) to (53, 31)
        Just apply the same transformation to the left hand according to the pattern.
        The rest is the same as the default model
    The point for the head armor layer is the head point shifted 32 squares to the right.
    The armor points of the right leg, body, and right hand are equal to the points of the right leg, body, and right hand moved down 16 units.
    The left leg armor layer needs to move 16 spaces to the left.
    The left-hand armor layer needs to move 16 slots to the right
*/

interface ResolvedSkin {
    url: string;
    slim: boolean;
    /** 贴图缓存身份：同一皮肤（含 slim 标记）复用同一套切片 */
    key: string;
}

/** 一套 64×64 皮肤图集按经典/slim 模型切出来的部位贴图；盔甲层比对应皮肤部位宽 1 个源像素 */
export interface SkinTextures {
    key: string;
    slim: boolean;
    head: PIXI.Texture;
    body: PIXI.Texture;
    leftArm: PIXI.Texture;
    rightArm: PIXI.Texture;
    leftLeg: PIXI.Texture;
    rightLeg: PIXI.Texture;
    helmet: PIXI.Texture;
    bodyArmor: PIXI.Texture;
    leftArmArmor: PIXI.Texture;
    rightArmArmor: PIXI.Texture;
    leftLegArmor: PIXI.Texture;
    rightLegArmor: PIXI.Texture;
}

interface PlayerParts {
    container: PIXI.Container;
    head: PIXI.Sprite;
    helmet: PIXI.Sprite;
    body: PIXI.Sprite;
    bodyArmor: PIXI.Sprite;
    leftArm: PIXI.Container;
    rightArm: PIXI.Container;
    leftLeg: PIXI.Container;
    rightLeg: PIXI.Container;
    taking: PIXI.Sprite;
    skinKey: string;
    slim: boolean;
}

interface NameTag {
    container: PIXI.Container;
    background: PIXI.Graphics;
    label: PIXI.Text;
    width: number;
    height: number;
    username: string;
}

const STEVE_SKIN_URL: string = 'assets/images/games/player/players.png';
const ALEX_SKIN_URL: string = 'assets/images/games/player/players_slim.png';
const STEVE_SKIN_KEY: string = 'steve';
const NAME_TAG_PADDING: number = 4;
const NAME_TAG_MARGIN: number = 4;
const NAME_TAG_ALPHA: number = 0.5;

let localProfile: LanPlayerProfile = createDefaultProfile();
let localParts: PlayerParts | null = null;
const remoteParts: Map<string, PlayerParts> = new Map();

const skinTextureCache: Map<string, SkinTextures> = new Map();
const resolvedSkins: WeakMap<LanPlayerProfile, ResolvedSkin> = new WeakMap();

// 名字标签单独一层：不放进会被 applyLightTint 压暗的玩家容器
const nameTagLayer: PIXI.Container = new PIXI.Container();
const nameTags: Map<string, NameTag> = new Map();
const nameTagStyle: PIXI.TextStyle = new PIXI.TextStyle({
    fontFamily: 'Unifont',
    fontSize: 16,
    fill: '#ffffff',
});

function createDefaultProfile(): LanPlayerProfile {
    return {
        username: 'Player',
        skin: skinState.steve,
        customSkin: null,
        isCustomSkinSlim: false,
    };
}

function resolveSkin(profile: LanPlayerProfile | null): ResolvedSkin {
    if (profile === null) {
        return { url: STEVE_SKIN_URL, slim: false, key: STEVE_SKIN_KEY };
    }

    const cached: ResolvedSkin | undefined = resolvedSkins.get(profile);
    if (cached !== undefined) {
        return cached;
    }

    let resolved: ResolvedSkin;
    if (profile.skin === skinState.alex) {
        resolved = { url: ALEX_SKIN_URL, slim: true, key: 'alex' };
    } else if (profile.skin === skinState.custom
        && typeof profile.customSkin === 'string'
        && profile.customSkin !== '') {
        const slim: boolean = profile.isCustomSkinSlim;
        resolved = {
            url: profile.customSkin,
            slim: slim,
            key: (slim ? 'custom-slim:' : 'custom-classic:') + profile.customSkin,
        };
    } else {
        resolved = { url: STEVE_SKIN_URL, slim: false, key: STEVE_SKIN_KEY };
    }

    resolvedSkins.set(profile, resolved);
    return resolved;
}

function sliceSkinTextures(baseTexture: PIXI.BaseTexture, slim: boolean, key: string): SkinTextures {
    baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
    const armWidth: number = slim ? 3 : 4;
    return {
        key: key,
        slim: slim,
        head: new PIXI.Texture(baseTexture, new PIXI.Rectangle(8, 8, 8, 8)),
        body: new PIXI.Texture(baseTexture, new PIXI.Rectangle(20, 20, 8, 12)),
        leftArm: new PIXI.Texture(baseTexture, new PIXI.Rectangle(44, 20, armWidth, 12)),
        rightArm: new PIXI.Texture(baseTexture, new PIXI.Rectangle(36, 52, armWidth, 12)),
        leftLeg: new PIXI.Texture(baseTexture, new PIXI.Rectangle(4, 20, 4, 12)),
        rightLeg: new PIXI.Texture(baseTexture, new PIXI.Rectangle(20, 52, 4, 12)),
        helmet: new PIXI.Texture(baseTexture, new PIXI.Rectangle(40, 8, 8, 8)),
        bodyArmor: new PIXI.Texture(baseTexture, new PIXI.Rectangle(20, 36, 8, 12)),
        leftArmArmor: new PIXI.Texture(baseTexture, new PIXI.Rectangle(44, 36, armWidth, 12)),
        rightArmArmor: new PIXI.Texture(baseTexture, new PIXI.Rectangle(52, 52, armWidth, 12)),
        leftLegArmor: new PIXI.Texture(baseTexture, new PIXI.Rectangle(4, 36, 4, 12)),
        rightLegArmor: new PIXI.Texture(baseTexture, new PIXI.Rectangle(4, 52, 4, 12)),
    };
}

/** 按玩家资料解析并缓存皮肤贴图；贴图加载失败时回退 Steve */
export function getSkinTextures(profile: LanPlayerProfile | null): SkinTextures {
    const resolved: ResolvedSkin = resolveSkin(profile);
    const cached: SkinTextures | undefined = skinTextureCache.get(resolved.key);
    if (cached !== undefined) {
        return cached;
    }

    const baseTexture: PIXI.BaseTexture = PIXI.BaseTexture.from(resolved.url);
    const textures: SkinTextures = sliceSkinTextures(baseTexture, resolved.slim, resolved.key);
    skinTextureCache.set(resolved.key, textures);

    if (!baseTexture.valid && resolved.key !== STEVE_SKIN_KEY) {
        baseTexture.once('error', (): void => {
            console.warn('load player skin error, falling back to steve', resolved.url.slice(0, 64));
            // 缓存换成 Steve 后 key 会变化，渲染层下一帧会据此重建部件
            skinTextureCache.set(resolved.key, getSkinTextures(null));
        });
    }

    return textures;
}

function createPlayerParts(textures: SkinTextures): PlayerParts {
    const armWidth: number = textures.slim ? 12 : 16;
    // 盔甲层比皮肤部位宽 1 个源像素（×4 倍像素缩放）
    const armorArmWidth: number = (textures.slim ? 4 : 5) * 4;
    // 盔甲袖子的中心在手臂中点，slim 手臂更窄，中心相应内移
    const leftSleeveX: number = textures.slim ? -6 : -8;
    const rightSleeveX: number = textures.slim ? 6 : 8;

    const head = new PIXI.Sprite(textures.head);
    head.width = 32; head.height = 32;
    head.position.set(16, 0);

    const helmet = new PIXI.Sprite(textures.helmet);
    helmet.width = 36; helmet.height = 32;
    helmet.anchor.set(0.5, 0);
    helmet.position.set(32, 0);

    const body = new PIXI.Sprite(textures.body);
    body.width = 32; body.height = 48;
    body.position.set(16, 32);

    const bodyArmor = new PIXI.Sprite(textures.bodyArmor);
    bodyArmor.width = 36; bodyArmor.height = 48;
    bodyArmor.anchor.set(0.5, 0);
    bodyArmor.position.set(32, 32);

    // 手臂/腿用容器包住皮肤层和盔甲层，旋转时两层一起摆动
    const leftArm = new PIXI.Container();
    leftArm.position.set(16, 32);
    const leftArmSkin = new PIXI.Sprite(textures.leftArm);
    leftArmSkin.width = armWidth; leftArmSkin.height = 48;
    leftArmSkin.anchor.set(1, 0);
    const leftArmArmor = new PIXI.Sprite(textures.leftArmArmor);
    leftArmArmor.width = armorArmWidth; leftArmArmor.height = 48;
    leftArmArmor.anchor.set(0.5, 0);
    leftArmArmor.position.set(leftSleeveX, 0);
    leftArm.addChild(leftArmSkin, leftArmArmor);

    const rightArm = new PIXI.Container();
    rightArm.position.set(48, 32);
    const rightArmSkin = new PIXI.Sprite(textures.rightArm);
    rightArmSkin.width = armWidth; rightArmSkin.height = 48;
    rightArmSkin.anchor.set(0, 0);
    const rightArmArmor = new PIXI.Sprite(textures.rightArmArmor);
    rightArmArmor.width = armorArmWidth; rightArmArmor.height = 48;
    rightArmArmor.anchor.set(0.5, 0);
    rightArmArmor.position.set(rightSleeveX, 0);
    rightArm.addChild(rightArmSkin, rightArmArmor);

    const leftLeg = new PIXI.Container();
    leftLeg.position.set(24, 80);
    const leftLegSkin = new PIXI.Sprite(textures.leftLeg);
    leftLegSkin.width = 16; leftLegSkin.height = 48;
    leftLegSkin.anchor.set(0.5, 0);
    const leftLegArmor = new PIXI.Sprite(textures.leftLegArmor);
    leftLegArmor.width = 20; leftLegArmor.height = 48;
    leftLegArmor.anchor.set(0.5, 0);
    leftLeg.addChild(leftLegSkin, leftLegArmor);

    const rightLeg = new PIXI.Container();
    rightLeg.position.set(40, 80);
    const rightLegSkin = new PIXI.Sprite(textures.rightLeg);
    rightLegSkin.width = 16; rightLegSkin.height = 48;
    rightLegSkin.anchor.set(0.5, 0);
    const rightLegArmor = new PIXI.Sprite(textures.rightLegArmor);
    rightLegArmor.width = 20; rightLegArmor.height = 48;
    rightLegArmor.anchor.set(0.5, 0);
    rightLeg.addChild(rightLegSkin, rightLegArmor);

    const taking = new PIXI.Sprite(PIXI.Texture.EMPTY);
    taking.anchor.set(0.5);
    taking.position.set(0, 60);

    const container = new PIXI.Container();

    // 腿在身体下层，避免摆腿时盖住躯干
    container.addChild(leftLeg, rightLeg, body, bodyArmor, head, helmet, leftArm, rightArm, taking);
    app.stage.addChild(container);
    container.zIndex = 3;

    return {
        container, head, helmet, body, bodyArmor, leftArm, rightArm, leftLeg, rightLeg, taking,
        skinKey: textures.key,
        slim: textures.slim,
    };
}

function rebuildPlayerParts(current: PlayerParts | null, textures: SkinTextures): PlayerParts {
    if (current !== null) {
        app.stage.removeChild(current.container);
        current.container.destroy({ children: true });
    }
    return createPlayerParts(textures);
}

// 手末端偏移向量的长度随 slim/经典手臂宽度变化
function handTipLength(parts: PlayerParts): number {
    return Math.hypot(parts.slim ? 6 : 8, 48);
}

// 更新本地玩家手持物品显示
function updateTakingItem(parts: PlayerParts): void {
    if (!can_drawPlayer) {return;}
    if (inventory.items[widgets.select].item === idOfBlock.air) {
        parts.taking.visible = false;
        return;
    }

    const slot = inventory.items[widgets.select];
    const isToolItem: boolean = isTool(slot.item);
    const flipDiag: boolean = flipDraw(slot.item); // 需要沿左下-右上对角线翻转的物品
    let tex: PIXI.Texture | null = null;
    if (slot.item < 512) {tex = blockTextures[slot.item] || null;}
    else {tex = itemTextures[slot.item] || null;}

    if (uistate.invenUI_isOpening() || slot.item === -1 || tex === null) {
        parts.taking.visible = false;
        return;
    }
    parts.taking.visible = true;
    parts.taking.texture = tex;

    if (isToolItem) { // 先赋值纹理再按纹理尺寸算 scale，避免 width/height setter 残留 _width 导致拉伸
        parts.taking.anchor.set(0, 1); // 工具（flipDraw 物品的 scale.x 再取反：对角镜像 = 轴翻转 + 旋转 90°，旋转见下方）
        parts.taking.scale.set(
            (player.rightOnMouse ? 1 : -1) * (flipDiag ? -1 : 1) * 48 / tex.orig.width,
            48 / tex.orig.height
        );
    } else { // 普通物品
        parts.taking.anchor.set(0.5);
        parts.taking.scale.set(24 / tex.orig.width, 24 / tex.orig.height);
    }

    // 根据玩家朝向决定物品在哪只手以及旋转
    let armAngle: number = 0;
    if (player.needRotateHand) {
        const handAngle: number = Math.sin(player.hand_rad) / 2;
        if (player.rightOnMouse && player.isRotateRighthand) {armAngle = -handAngle;}
        else if (!player.rightOnMouse && !player.isRotateRighthand) {armAngle = handAngle;}
    }

    // 与手末端中心相对锚点的偏移；slim 手臂更窄，手末端要相应内移
    const armHalfWidth: number = parts.slim ? 6 : 8;
    const tipLen: number = handTipLength(parts);
    const armX: number = player.rightOnMouse ? 48 : 16;
    const armY: number = 32;
    const tipX: number = player.rightOnMouse ? armHalfWidth : -armHalfWidth;
    const tipY: number = 48;

    // 手末端中心（旋转后的位置）
    const dx: number = tipX * Math.cos(armAngle) - tipY * Math.sin(armAngle);
    const dy: number = tipX * Math.sin(armAngle) + tipY * Math.cos(armAngle);
    const handX: number = armX + dx;
    const handY: number = armY + dy;

    if (isToolItem) {
        // 工具末端精确位于手末端中心
        parts.taking.position.set(handX, handY);
    } else {
        // 普通物品中心沿手臂方向外推
        const push: number = 4; // 物品中心到手的额外距离
        parts.taking.position.set(
            handX + dx / tipLen * push,
            handY + dy / tipLen * push
        );
    }

    // 物品随所在的手一起旋转；flipDraw 物品再沿左下-右上对角线镜像
    // （右手 +90°、左手 -90°，与 scale.x 的所在手翻转组合后左右对称）
    parts.taking.rotation = armAngle + (flipDiag ? (player.rightOnMouse ? Math.PI / 2 : -Math.PI / 2) : 0);
}

function updateLimbs(parts: PlayerParts, target: Players): void {
    if (target.needRotateHand) {
        const targetAngle = Math.sin(target.hand_rad) / 2;
        parts.leftArm.rotation = target.isRotateRighthand ? 0 : targetAngle;
        parts.rightArm.rotation = target.isRotateRighthand ? -targetAngle : 0;
    } else {
        parts.leftArm.rotation = 0;
        parts.rightArm.rotation = 0;
    }

    const legFactor = 2 - target.acc / 5;
    const legAngle = Math.sin(target.leg_rad) / legFactor;
    parts.leftLeg.rotation = -legAngle;
    parts.rightLeg.rotation = legAngle;
}

function createNameTag(username: string): NameTag {
    const label: PIXI.Text = new PIXI.Text(username, nameTagStyle);
    label.position.set(NAME_TAG_PADDING, NAME_TAG_PADDING);

    const background: PIXI.Graphics = new PIXI.Graphics();
    const container: PIXI.Container = new PIXI.Container();
    container.addChild(background, label);
    nameTagLayer.addChild(container);

    return { container, background, label, width: 0, height: 0, username: username };
}

function layoutNameTag(tag: NameTag): void {
    tag.width = Math.ceil(tag.label.width) + NAME_TAG_PADDING * 2;
    tag.height = Math.ceil(tag.label.height) + NAME_TAG_PADDING * 2;
    tag.background.clear();
    tag.background.beginFill(0x000000, NAME_TAG_ALPHA);
    tag.background.drawRect(0, 0, tag.width, tag.height);
    tag.background.endFill();
}

function removeNameTag(playerId: string): void {
    const tag: NameTag | undefined = nameTags.get(playerId);
    if (tag === undefined) {return;}

    nameTagLayer.removeChild(tag.container);
    tag.container.destroy({ children: true });
    nameTags.delete(playerId);
}

function hideNameTag(playerId: string): void {
    const tag: NameTag | undefined = nameTags.get(playerId);
    if (tag !== undefined) {tag.container.visible = false;}
}

// 只在其他玩家头顶显示名字；单人模式 remotePlayers 为空，自然不显示
function updateNameTag(playerId: string, username: string, drawX: number, drawY: number): void {
    let tag: NameTag | undefined = nameTags.get(playerId);
    if (tag === undefined) {
        tag = createNameTag(username);
        nameTags.set(playerId, tag);
        layoutNameTag(tag);
    } else if (tag.username !== username) {
        tag.username = username;
        tag.label.text = username;
        layoutNameTag(tag);
    }

    tag.container.visible = true;
    tag.container.position.set(drawX + 32 - tag.width / 2, drawY - tag.height - NAME_TAG_MARGIN);
}

function updateRemotePlayerRender(target: Players): void {
    const drawX: number = player.screen_x + target.x - player.x;
    const drawY: number = player.screen_y + target.y - player.y;

    if (!isOnScreen(drawX, drawY, target.width, target.height)) {
        const offscreenParts: PlayerParts | undefined = remoteParts.get(target.id);
        if (offscreenParts !== undefined) {offscreenParts.container.visible = false;}
        hideNameTag(target.id);
        return;
    }

    const profile: LanPlayerProfile | null = getPlayerProfile(target.id);
    const textures: SkinTextures = getSkinTextures(profile);
    let parts: PlayerParts | undefined = remoteParts.get(target.id);
    if (parts === undefined || parts.skinKey !== textures.key) {
        parts = rebuildPlayerParts(parts ?? null, textures);
        remoteParts.set(target.id, parts);
    }

    parts.taking.visible = false;
    parts.container.position.set(drawX, drawY);
    parts.container.visible = true;
    applyLightTint(parts.container, target.x + 32, target.y + 64);
    updateLimbs(parts, target);

    const username: string = profile !== null && profile.username !== '' ? profile.username : 'Player';
    updateNameTag(target.id, username, drawX, drawY);
}

export function updatePlayerRender(): void {
    if (!can_drawPlayer) {return;}

    const localTextures: SkinTextures = getSkinTextures(localProfile);
    if (localParts === null || localParts.skinKey !== localTextures.key) {
        localParts = rebuildPlayerParts(localParts, localTextures);
    }

    updateTakingItem(localParts);

    localParts.container.position.set(player.screen_x, player.screen_y);
    applyLightTint(localParts.container, player.x + 32, player.y + 64);
    updateLimbs(localParts, player);

    for (const target of remotePlayers.values()) {
        updateRemotePlayerRender(target);
    }

    for (const [playerId, parts] of remoteParts) {
        if (remotePlayers.has(playerId)) {continue;}
        app.stage.removeChild(parts.container);
        parts.container.destroy({ children: true });
        remoteParts.delete(playerId);
        removeNameTag(playerId);
    }
}

function main(): void {
    localProfile = getLanProfile();

    nameTagLayer.zIndex = 4;
    app.stage.addChild(nameTagLayer);

    localParts = createPlayerParts(getSkinTextures(localProfile));
    can_drawPlayer = true;
}
main();
