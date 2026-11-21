export interface ApioxImageSize {
    width: number;
    height: number;
}

function getSize(src: string): Promise<ApioxImageSize> {
    return new Promise((resolve, reject) => {
        const image: HTMLImageElement = new Image();
        image.onload = (): void => {
            resolve({ width: image.naturalWidth, height: image.naturalHeight });
        };
        image.onerror = (): void => {
            reject(new Error('cannot load image'));
        };
        image.src = src;
    });
}

export const apioxImage = {
    getSize,
};
