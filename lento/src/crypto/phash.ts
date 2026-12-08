import * as ImageManipulator from 'expo-image-manipulator';
import { Directory, File, Paths } from 'expo-file-system';
import jpeg from 'jpeg-js';
import { toByteArray } from 'base64-js';

const DCT_SIZE = 32;
const HASH_SIZE = 8;

export async function computeBagPhash(imageUri: string): Promise<string> {
    const resized = await ImageManipulator.manipulateAsync(
        imageUri,
        [{ resize: { width: DCT_SIZE, height: DCT_SIZE } }],
        { base64: true, format: ImageManipulator.SaveFormat.JPEG, compress: 1.0 }
    );

    if (!resized.base64) {
        throw new Error('ImageManipulator returned empty base64 output');
    }

    const jpegBytes = toByteArray(resized.base64);
    const decoded = jpeg.decode(jpegBytes, { useTArray: true });

    const grayMatrix: number[][] = Array.from({ length: DCT_SIZE }, () =>
        new Array<number>(DCT_SIZE).fill(0)
    );

    for (let y = 0; y < DCT_SIZE; y++) {
        for (let x = 0; x < DCT_SIZE; x++) {
            const idx = (y * DCT_SIZE + x) * 4;
            const r = decoded.data[idx];
            const g = decoded.data[idx + 1];
            const b = decoded.data[idx + 2];
            grayMatrix[y][x] = 0.299 * r + 0.587 * g + 0.114 * b;
        }
    }

    const dctMatrix = compute2DDCT(grayMatrix, DCT_SIZE);
    const lowFreqValues: number[] = [];

    for (let u = 0; u < HASH_SIZE; u++) {
        for (let v = 0; v < HASH_SIZE; v++) {
            lowFreqValues.push(dctMatrix[u][v]);
        }
    }

    const acValues = lowFreqValues.slice(1).sort((a, b) => a - b);
    const median = acValues[Math.floor(acValues.length / 2)];

    let bitString = '';
    for (let i = 0; i < lowFreqValues.length; i++) {
        bitString += lowFreqValues[i] > median ? '1' : '0';
    }

    return binaryToHex(bitString);
}

export function hammingDistance(hexHashA: string, hexHashB: string): number {
    if (hexHashA.length !== hexHashB.length) {
        throw new Error('Cannot compare pHashes of different lengths');
    }

    let distance = 0;
    for (let i = 0; i < hexHashA.length; i++) {
        const xor = parseInt(hexHashA[i], 16) ^ parseInt(hexHashB[i], 16);
        distance += ((xor >> 3) & 1) + ((xor >> 2) & 1) + ((xor >> 1) & 1) + (xor & 1);
    }
    return distance;
}

export async function persistEvidencePhoto(
    tempCameraUri: string,
    manifestId: string,
    stage: 'checkin' | 'checkout'
): Promise<string> {
    const evidenceDir = new Directory(Paths.document, 'evidence');
    if (!evidenceDir.exists) {
        evidenceDir.create({ intermediates: true, idempotent: true });
    }

    const sourceFile = new File(tempCameraUri);
    const destFile = new File(evidenceDir, `${manifestId}_${stage}_${Date.now()}.jpg`);
    await sourceFile.copy(destFile, { overwrite: true });
    return destFile.uri;
}

function compute2DDCT(matrix: number[][], N: number): number[][] {
    const result: number[][] = Array.from({ length: N }, () =>
        new Array<number>(N).fill(0)
    );

    const c = (k: number) => (k === 0 ? 1 / Math.sqrt(2) : 1);

    for (let u = 0; u < HASH_SIZE; u++) {
        for (let v = 0; v < HASH_SIZE; v++) {
            let sum = 0;
            for (let x = 0; x < N; x++) {
                const cosX = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
                for (let y = 0; y < N; y++) {
                    const cosY = Math.cos(((2 * y + 1) * v * Math.PI) / (2 * N));
                    sum += matrix[x][y] * cosX * cosY;
                }
            }
            result[u][v] = 0.25 * c(u) * c(v) * sum;
        }
    }

    return result;
}

function binaryToHex(bits: string): string {
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) {
        hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
}