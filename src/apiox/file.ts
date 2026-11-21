// 文件读取包装：皮肤上传只接受 PNG
const PNG_SIGNATURE: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DATA_URL_PREFIX: string = 'data:image/png;base64,';
const MAX_PNG_FILE_SIZE: number = 1024 * 1024;

function readArrayBuffer(file: File): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
        const reader: FileReader = new FileReader();
        reader.onload = (): void => {
            if (reader.result instanceof ArrayBuffer) {
                resolve(reader.result);
            } else {
                reject(new Error('cannot read file as ArrayBuffer'));
            }
        };
        reader.onerror = (): void => {
            reject(reader.error ?? new Error('cannot read file'));
        };
        reader.readAsArrayBuffer(file);
    });
}

function bytesToBase64(bytes: Uint8Array): string {
    let binary: string = '';
    const chunkSize: number = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

function hasPngSignature(bytes: Uint8Array): boolean {
    if (bytes.length < PNG_SIGNATURE.length) {return false;}
    for (let i = 0; i < PNG_SIGNATURE.length; i++) {
        if (bytes[i] !== PNG_SIGNATURE[i]) {return false;}
    }
    return true;
}

async function readPngAsDataURL(file: File): Promise<string> {
    if (file.size > MAX_PNG_FILE_SIZE) {
        throw new Error('skin file is too large');
    }
    const buffer: ArrayBuffer = await readArrayBuffer(file);
    const bytes: Uint8Array = new Uint8Array(buffer);
    if (!hasPngSignature(bytes)) {
        throw new Error('file is not a png image');
    }
    return PNG_DATA_URL_PREFIX + bytesToBase64(bytes);
}

export const apioxFile = {
    readPngAsDataURL,
};
