import { ApioxObject, apiObjects } from '../apiox/dom.js';
import { apioxEvent, ApioxAnyEvent, ApioxKeyboardEvent } from '../apiox/event.js';
import { apioxFile } from '../apiox/file.js';
import { ApioxImageSize, apioxImage } from '../apiox/image.js';
import { log } from '../apiox/method.js';
import { apioxTime } from '../apiox/time.js';
import { ensureDefaultUserMessage, loadUserMessage, saveUserMessage, skinState, userMessage } from '../user/user.js';
import { getSkinImageUrl, refreshStartPlayerSkins, renderUserEntrance } from './contentRenderer.js';

const SKIN_IMAGE_SIZE: number = 64;
const HINT_DURATION: number = 3000;

interface UserMessageElements {
    userEntrance: ApioxObject;
    userMessagePage: ApioxObject;
    backButton: ApioxObject;
    whiteBlock1: ApioxObject;
    whiteBlock2: ApioxObject;
    userNameInput: ApioxObject;
    skinPreviewImage: ApioxObject;
    skinPreviewArmorImage: ApioxObject;
    steveButton: ApioxObject;
    alexButton: ApioxObject;
    customButton: ApioxObject;
    uploadInput: ApioxObject;
    hintText: ApioxObject;
    skinModelDialog: ApioxObject;
    skinModelSlimButton: ApioxObject;
    skinModelClassicButton: ApioxObject;
}

let elements: UserMessageElements | null = null;
let whiteBlock1Display: string = '';
let whiteBlock2Display: string = '';
let hintTimer: number | null = null;
let pageOpen: boolean = false;
let modelChoiceResolve: ((slim: boolean) => void) | null = null;

function getElements(): UserMessageElements {
    if (elements === null) {
        elements = {
            userEntrance: new ApioxObject('userEntrance'),
            userMessagePage: new ApioxObject('userMessagePage'),
            backButton: new ApioxObject('backFromUserMessage'),
            whiteBlock1: new ApioxObject('whiteBlock1'),
            whiteBlock2: new ApioxObject('whiteBlock2'),
            userNameInput: new ApioxObject('userNameInput'),
            skinPreviewImage: new ApioxObject('userSkinPreviewImage'),
            skinPreviewArmorImage: new ApioxObject('userSkinPreviewArmorImage'),
            steveButton: new ApioxObject('userSkinSteve'),
            alexButton: new ApioxObject('userSkinAlex'),
            customButton: new ApioxObject('userSkinCustom'),
            uploadInput: new ApioxObject('userSkinFile'),
            hintText: new ApioxObject('userMessageHint'),
            skinModelDialog: new ApioxObject('skinModelDialog'),
            skinModelSlimButton: new ApioxObject('skinModelSlim'),
            skinModelClassicButton: new ApioxObject('skinModelClassic'),
        };
    }
    return elements;
}

function getI18nText(key: string): string {
    const win: any = apiObjects.win;
    return typeof win.t === 'function' ? win.t(key) : key;
}

function showHint(key: string): void {
    const hint: ApioxObject = getElements().hintText;
    hint.domProperty('textContent', getI18nText(key));
    hint.show();
    if (hintTimer !== null) {apioxTime.clearOut(hintTimer);}
    hintTimer = apioxTime.setOut((): void => {
        hint.hide();
        hintTimer = null;
    }, HINT_DURATION);
}

function clearHint(): void {
    if (hintTimer !== null) {
        apioxTime.clearOut(hintTimer);
        hintTimer = null;
    }
    getElements().hintText.hide();
}

// 上传皮肤时询问一次模型类型，选择后立即关闭弹窗
function askSkinModel(): Promise<boolean> {
    return new Promise((resolve) => {
        modelChoiceResolve = resolve;
        getElements().skinModelDialog.show('flex');
    });
}

function chooseSkinModel(slim: boolean): void {
    getElements().skinModelDialog.hide();
    if (modelChoiceResolve === null) {return;}
    const resolve = modelChoiceResolve;
    modelChoiceResolve = null;
    resolve(slim);
}

function setSelected(element: ApioxObject, selected: boolean): void {
    if (selected) {
        element.addClass('selected');
    } else {
        element.removeClass('selected');
    }
}

function syncPageFromUser(): void {
    const els: UserMessageElements = getElements();
    const skinUrl: string = getSkinImageUrl();
    els.userNameInput.domProperty('value', userMessage.username);
    els.skinPreviewImage.domProperty('src', skinUrl);
    els.skinPreviewArmorImage.domProperty('src', skinUrl);
    setSelected(els.steveButton, userMessage.skin === skinState.steve);
    setSelected(els.alexButton, userMessage.skin === skinState.alex);
    setSelected(els.customButton, userMessage.skin === skinState.custom);
    els.customButton.domProperty('disabled', userMessage.customSkin === null);
}

// 用户名不能为空：空值会恢复成已保存的名字并给出提示
function commitUserName(): boolean {
    const input: ApioxObject = getElements().userNameInput;
    const raw: string = String(input.domProperty('value') ?? '').trim();
    if (raw === '') {
        input.domProperty('value', userMessage.username);
        showHint('userMessage.emptyName');
        return false;
    }
    if (raw === userMessage.username) {return true;}

    userMessage.username = raw;
    void saveUserMessage();
    renderUserEntrance();
    return true;
}

function selectSkin(skin: skinState): void {
    if (skin === skinState.custom && userMessage.customSkin === null) {return;}
    // 换肤会刷新页面状态，先把输入框中尚未提交的用户名保存下来
    commitUserName();
    userMessage.skin = skin;
    void saveUserMessage();
    renderUserEntrance();
    refreshStartPlayerSkins();
    syncPageFromUser();
    clearHint();
}

async function handleSkinFile(file: File | null): Promise<void> {
    if (file === null || modelChoiceResolve !== null) {return;}
    // 上传流程结束后会刷新页面状态，先保存尚未提交的用户名
    commitUserName();
    try {
        const dataUrl: string = await apioxFile.readPngAsDataURL(file);
        const size: ApioxImageSize = await apioxImage.getSize(dataUrl);
        if (size.width !== SKIN_IMAGE_SIZE || size.height !== SKIN_IMAGE_SIZE) {
            throw new Error(`skin must be ${SKIN_IMAGE_SIZE}x${SKIN_IMAGE_SIZE}, got ${size.width}x${size.height}`);
        }

        const slim: boolean = await askSkinModel();
        userMessage.isCustomSkinSlim = slim;
        userMessage.customSkin = dataUrl;
        userMessage.skin = skinState.custom;
        await saveUserMessage();
        renderUserEntrance();
        refreshStartPlayerSkins();
        syncPageFromUser();
        clearHint();
    } catch (error) {
        log.warn('userMessagePage.ts cannot use this skin file', error);
        showHint('userMessage.invalidSkin');
    } finally {
        getElements().uploadInput.domProperty('value', '');
    }
}

function openUserMessagePage(): void {
    if (pageOpen) {return;}
    const els: UserMessageElements = getElements();
    whiteBlock1Display = els.whiteBlock1.domstyle('display');
    whiteBlock2Display = els.whiteBlock2.domstyle('display');
    els.whiteBlock1.hide();
    els.whiteBlock2.hide();
    syncPageFromUser();
    clearHint();
    els.userMessagePage.show('flex');
    pageOpen = true;
}

function closeUserMessagePage(): void {
    if (!pageOpen) {return;}
    if (!commitUserName()) {return;}

    const els: UserMessageElements = getElements();
    els.userMessagePage.hide();
    els.whiteBlock1.domstyle('display', whiteBlock1Display);
    els.whiteBlock2.domstyle('display', whiteBlock2Display);
    renderUserEntrance();
    pageOpen = false;
}

function initUserMessagePage(): void {
    const els: UserMessageElements = getElements();

    // 先显示默认用户，再异步读取 localforage 覆盖，避免入口出现空名字
    ensureDefaultUserMessage();
    renderUserEntrance();
    syncPageFromUser();

    els.userEntrance.on('click', (event: ApioxAnyEvent): void => {
        event.stopPropagation();
        openUserMessagePage();
    });

    // 页面内点击不触发开始界面的“点击空白处开始”
    els.userMessagePage.on('click', (event: ApioxAnyEvent): void => {
        event.stopPropagation();
    });

    els.backButton.on('click', (event: ApioxAnyEvent): void => {
        event.stopPropagation();
        closeUserMessagePage();
    });
    els.backButton.on('keydown', (event: ApioxAnyEvent): void => {
        if (event instanceof ApioxKeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            closeUserMessagePage();
        }
    });

    els.userNameInput.on('change', (): void => {commitUserName();});
    els.userNameInput.on('keydown', (event: ApioxAnyEvent): void => {
        if (event instanceof ApioxKeyboardEvent && event.key === 'Enter') {
            event.preventDefault();
            commitUserName();
        }
    });

    els.steveButton.on('click', (): void => {selectSkin(skinState.steve);});
    els.alexButton.on('click', (): void => {selectSkin(skinState.alex);});
    els.customButton.on('click', (): void => {selectSkin(skinState.custom);});
    els.skinModelSlimButton.on('click', (): void => {chooseSkinModel(true);});
    els.skinModelClassicButton.on('click', (): void => {chooseSkinModel(false);});

    els.uploadInput.on('change', (): void => {
        const files: FileList | null = els.uploadInput.domProperty('files') as FileList | null;
        const file: File | null = files !== null && files.length > 0 ? files[0] : null;
        void handleSkinFile(file);
    });

    void loadUserMessage().then((): void => {
        renderUserEntrance();
        refreshStartPlayerSkins();
        syncPageFromUser();
        els.userEntrance.addClass('userEntranceReady');
    });
}

function main(): void {
    if (apiObjects.dcm.readyState === 'loading') {
        apioxEvent.listenGlobal('DOMContentLoaded', (): void => {initUserMessagePage();});
    } else {
        initUserMessagePage();
    }
}

main();
