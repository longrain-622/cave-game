import * as PIXI from 'pixi.js';
import { room } from '../constants/generic.js';
import { ensureAssetsInit } from '../constants/pixiAssets.js';
import { ApioxObject } from '../apiox/dom.js';
import { apiMethod, log } from '../apiox/method.js';
import { ensureDefaultUserMessage, skinState, userMessage } from '../user/user.js';

// 开始界面画布尺寸：宽度与 #whiteBlock2 的网格列宽一致，高度与 #startingCanvasHost 保持一致
const START_SURFACE_WIDTH: number = Math.floor(room.width * 0.75);
const START_SURFACE_HEIGHT: number = 540;
const SKIN_SCALE: number = 5;
const SKIN_WIDTH: number = 16 * SKIN_SCALE;
const SKIN_HEIGHT: number = 32 * SKIN_SCALE;
const SKIN_TOP_Y: number = 128;
const MULTI_TRIANGLE_SPREAD: number = SKIN_WIDTH + 8;

// 用户入口头像来源：头像区域 (8, 8, 8, 8) 由 CSS 裁切
const STEVE_SKIN_URL: string = 'assets/images/games/player/players.png';
const ALEX_SKIN_URL: string = 'assets/images/games/player/players_slim.png';

let contentApp: PIXI.Application | null = null;
let startScene: PIXI.Container | null = null;
let startSkinsLoaded: boolean = false;
let userNameTextElement: ApioxObject | null = null;
let profileImageElement: ApioxObject | null = null;
let profileArmorImageElement: ApioxObject | null = null;
let startSteveSkinTexture: PIXI.BaseTexture | null = null;
let startAlexSkinTexture: PIXI.BaseTexture | null = null;
let singlePlayerFigure: PIXI.Container | null = null;
let multiTopFigure: PIXI.Container | null = null;
let playerSkinRequestId: number = 0;

function applyCanvasSurface(canvas: HTMLCanvasElement, container: Element, width: number, height: number, pointerEvents: string): void {
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.width = String(width) + 'px';
    canvas.style.height = String(height) + 'px';
    canvas.style.pointerEvents = pointerEvents;
    // 画布随 content 一起被 CSS 缩放，禁用浏览器插值以保持像素锐利
    canvas.style.imageRendering = 'pixelated';
    container.appendChild(canvas);
}

function getUserEntranceElements(): { name: ApioxObject; image: ApioxObject; armorImage: ApioxObject } {
    if (userNameTextElement === null) {userNameTextElement = new ApioxObject('userNameText');}
    if (profileImageElement === null) {profileImageElement = new ApioxObject('profileImage');}
    if (profileArmorImageElement === null) {profileArmorImageElement = new ApioxObject('profileArmorImage');}
    return { name: userNameTextElement, image: profileImageElement, armorImage: profileArmorImageElement };
}

/** 当前皮肤对应的 64×64 来源图；自定义皮肤直接使用上传的 PNG */
export function getSkinImageUrl(): string {
    if (userMessage.skin === skinState.custom && userMessage.customSkin !== null && userMessage.customSkin !== '') {
        return userMessage.customSkin;
    }
    if (userMessage.skin === skinState.alex) {return ALEX_SKIN_URL;}
    return STEVE_SKIN_URL;
}

/** 把用户名与皮肤头像（皮肤层 + 盔甲层）渲染到开始界面右上角的用户入口 */
export function renderUserEntrance(): void {
    const elements = getUserEntranceElements();
    const skinUrl: string = getSkinImageUrl();
    elements.name.domProperty('textContent', userMessage.username);
    elements.image.domProperty('src', skinUrl);
    elements.armorImage.domProperty('src', skinUrl);
}

function createSkinSprite(texture: PIXI.Texture): PIXI.Sprite {
    texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
    const sprite = new PIXI.Sprite(texture);
    sprite.anchor.set(0.5, 0);
    sprite.scale.set(SKIN_SCALE);
    return sprite;
}

// 开始界面中显示玩家皮肤的 16×32 全身容器，pivot 放在顶部中心
function createPlayerFigure(x: number, y: number): PIXI.Container {
    const container = new PIXI.Container();
    container.pivot.set(8, 0);
    container.scale.set(SKIN_SCALE);
    container.position.set(x, y);
    return container;
}

function clearPlayerFigure(container: PIXI.Container): void {
    const children: PIXI.DisplayObject[] = container.removeChildren();
    for (const child of children) {
        child.destroy({ children: true, texture: false, baseTexture: false });
    }
}

// 从 64×64 皮肤中取一个部位，按 16×32 全身图的位置摆放（坐标与 playerRender.ts 一致）
function addSkinPart(
    container: PIXI.Container,
    baseTexture: PIXI.BaseTexture,
    rect: PIXI.Rectangle,
    x: number,
    y: number,
    width: number,
    height: number
): void {
    const sprite = new PIXI.Sprite(new PIXI.Texture(baseTexture, rect));
    sprite.position.set(x, y);
    sprite.width = width;
    sprite.height = height;
    container.addChild(sprite);
}

// 盔甲层比对应的皮肤部位宽 1 个源像素；用 anchor 让盔甲中心与皮肤部位中心重合
function addArmorPart(
    container: PIXI.Container,
    baseTexture: PIXI.BaseTexture,
    rect: PIXI.Rectangle,
    baseX: number,
    y: number,
    height: number
): void {
    const sprite = new PIXI.Sprite(new PIXI.Texture(baseTexture, rect));
    sprite.anchor.set(0.5, 0);
    sprite.position.set(baseX + rect.width / 2, y);
    sprite.width = rect.width + 1;
    sprite.height = height;
    container.addChild(sprite);
}

// 先用皮肤层拼出 16×32 全身图，再把盔甲层盖在上面
function buildPlayerFigure(container: PIXI.Container, baseTexture: PIXI.BaseTexture, slim: boolean): void {
    clearPlayerFigure(container);

    // 皮肤层
    addSkinPart(container, baseTexture, new PIXI.Rectangle(8, 8, 8, 8), 4, 0, 8, 8); // 头
    addSkinPart(container, baseTexture, new PIXI.Rectangle(20, 20, 8, 12), 4, 8, 8, 12); // 身体
    if (slim) {
        addSkinPart(container, baseTexture, new PIXI.Rectangle(44, 20, 3, 12), 1, 8, 3, 12); // 左臂（slim）
        addSkinPart(container, baseTexture, new PIXI.Rectangle(36, 52, 3, 12), 12, 8, 3, 12); // 右臂（slim）
    } else {
        addSkinPart(container, baseTexture, new PIXI.Rectangle(44, 20, 4, 12), 0, 8, 4, 12); // 左臂
        addSkinPart(container, baseTexture, new PIXI.Rectangle(36, 52, 4, 12), 12, 8, 4, 12); // 右臂
    }
    addSkinPart(container, baseTexture, new PIXI.Rectangle(4, 20, 4, 12), 4, 20, 4, 12); // 左腿
    addSkinPart(container, baseTexture, new PIXI.Rectangle(20, 52, 4, 12), 8, 20, 4, 12); // 右腿

    // 盔甲层：采样点按 playerRender.ts；宽度比皮肤层多 1 个源像素
    addArmorPart(container, baseTexture, new PIXI.Rectangle(40, 8, 8, 8), 4, 0, 8); // 头盔
    addArmorPart(container, baseTexture, new PIXI.Rectangle(20, 36, 8, 12), 4, 8, 12); // 身体盔甲
    if (slim) {
        addArmorPart(container, baseTexture, new PIXI.Rectangle(44, 36, 3, 12), 1, 8, 12); // 左臂盔甲（slim）
        addArmorPart(container, baseTexture, new PIXI.Rectangle(52, 52, 3, 12), 12, 8, 12); // 右臂盔甲（slim）
    } else {
        addArmorPart(container, baseTexture, new PIXI.Rectangle(44, 36, 4, 12), 0, 8, 12); // 左臂盔甲
        addArmorPart(container, baseTexture, new PIXI.Rectangle(52, 52, 4, 12), 12, 8, 12); // 右臂盔甲
    }
    addArmorPart(container, baseTexture, new PIXI.Rectangle(4, 36, 4, 12), 4, 20, 12); // 左腿盔甲
    addArmorPart(container, baseTexture, new PIXI.Rectangle(4, 52, 4, 12), 8, 20, 12); // 右腿盔甲
}

/** 用玩家当前皮肤刷新开始界面单人入口和多人入口中间的形象 */
export function refreshStartPlayerSkins(): void {
    if (!startSkinsLoaded || singlePlayerFigure === null || multiTopFigure === null) {return;}

    const singleFigure: PIXI.Container = singlePlayerFigure;
    const topFigure: PIXI.Container = multiTopFigure;
    const skin: skinState = userMessage.skin;

    if (skin === skinState.steve) {
        playerSkinRequestId++;
        if (startSteveSkinTexture !== null) {
            buildPlayerFigure(singleFigure, startSteveSkinTexture, false);
            buildPlayerFigure(topFigure, startSteveSkinTexture, false);
        }
        return;
    }

    if (skin === skinState.alex) {
        playerSkinRequestId++;
        if (startAlexSkinTexture !== null) {
            buildPlayerFigure(singleFigure, startAlexSkinTexture, true);
            buildPlayerFigure(topFigure, startAlexSkinTexture, true);
        }
        return;
    }

    const skinUrl: string = getSkinImageUrl();
    const slim: boolean = userMessage.isCustomSkinSlim;
    const requestId: number = ++playerSkinRequestId;
    const customTexture: PIXI.BaseTexture = PIXI.BaseTexture.from(skinUrl);
    customTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;

    const apply = (): void => {
        if (requestId !== playerSkinRequestId || userMessage.skin !== skinState.custom || getSkinImageUrl() !== skinUrl) {return;}
        buildPlayerFigure(singleFigure, customTexture, slim);
        buildPlayerFigure(topFigure, customTexture, slim);
    };

    if (customTexture.valid) {
        apply();
    } else {
        customTexture.once('loaded', apply);
        customTexture.once('error', (): void => {
            if (requestId !== playerSkinRequestId || userMessage.skin !== skinState.custom || getSkinImageUrl() !== skinUrl) {return;}
            if (startSteveSkinTexture !== null) {
                buildPlayerFigure(singleFigure, startSteveSkinTexture, false);
                buildPlayerFigure(topFigure, startSteveSkinTexture, false);
            }
        });
    }
}

async function loadStartSkins(scene: PIXI.Container): Promise<void> {
    if (startSkinsLoaded) {return;}
    try {
        await ensureAssetsInit();
        const steveBodyTexture: PIXI.Texture = await PIXI.Assets.load('/assets/images/games/player/steve.png');
        const alexBodyTexture: PIXI.Texture = await PIXI.Assets.load('/assets/images/games/player/alex.png');
        const steveSkinTexture: PIXI.Texture = await PIXI.Assets.load('/assets/images/games/player/players.png');
        const alexSkinTexture: PIXI.Texture = await PIXI.Assets.load('/assets/images/games/player/players_slim.png');
        steveBodyTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
        alexBodyTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
        steveSkinTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
        alexSkinTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
        startSteveSkinTexture = steveSkinTexture.baseTexture;
        startAlexSkinTexture = alexSkinTexture.baseTexture;

        // 单人游戏文本正下方：玩家当前皮肤
        singlePlayerFigure = createPlayerFigure(START_SURFACE_WIDTH * 0.25, SKIN_TOP_Y);
        scene.addChild(singlePlayerFigure);

        // 多人游戏文本下方：上方玩家当前皮肤，左下 Alex，右下 Steve，呈三角形
        const multiCenterX: number = START_SURFACE_WIDTH * 0.75;
        const multiBottomY: number = SKIN_TOP_Y + SKIN_HEIGHT / 2;
        multiTopFigure = createPlayerFigure(multiCenterX, SKIN_TOP_Y);
        const multiLeftSkin = createSkinSprite(alexBodyTexture);
        const multiRightSkin = createSkinSprite(steveBodyTexture);
        multiLeftSkin.position.set(multiCenterX - MULTI_TRIANGLE_SPREAD, multiBottomY);
        multiRightSkin.position.set(multiCenterX + MULTI_TRIANGLE_SPREAD, multiBottomY);
        scene.addChild(multiTopFigure, multiLeftSkin, multiRightSkin);

        startSkinsLoaded = true;
        refreshStartPlayerSkins();
    } catch (e) {
        log.warn('contentRenderer.ts cannot load player skins', e);
    }
}

function getStartScene(app: PIXI.Application): PIXI.Container {
    if (startScene === null) {
        startScene = new PIXI.Container();
        startScene.zIndex = 10;
        app.stage.addChild(startScene);
        void loadStartSkins(startScene);
    }
    return startScene;
}

/** 获取开始界面与存档列表共用的 PixiJS Application */
export function getContentApp(): PIXI.Application {
    if (contentApp === null) {
        contentApp = new PIXI.Application({
            width: START_SURFACE_WIDTH,
            height: START_SURFACE_HEIGHT,
            antialias: false,
            backgroundAlpha: 0,
        });
        contentApp.stage.sortableChildren = true;
    }
    return contentApp;
}

/** 初始化开始界面的渲染内容 */
export function initContentRenderer(): void {
    ensureDefaultUserMessage();
    renderUserEntrance();
    getStartScene(getContentApp());
    showStartSurface();
}

/** 把共享画布挂到开始界面的人物区域并显示人物 */
export function showStartSurface(): void {
    const app: PIXI.Application = getContentApp();
    const canvas = app.view as HTMLCanvasElement;
    const host: Element | null = apiMethod.select('#startingCanvasHost');

    app.renderer.resize(START_SURFACE_WIDTH, START_SURFACE_HEIGHT);
    if (host) {
        applyCanvasSurface(canvas, host, START_SURFACE_WIDTH, START_SURFACE_HEIGHT, 'none');
    }
    getStartScene(app).visible = true;
}

/** 把共享画布挂到存档列表区域并隐藏开始界面人物 */
export function showArchiveSurface(container: Element, width: number, height: number): void {
    const app: PIXI.Application = getContentApp();
    const canvas = app.view as HTMLCanvasElement;

    app.renderer.resize(width, height);
    applyCanvasSurface(canvas, container, width, height, 'auto');
    getStartScene(app).visible = false;
}
