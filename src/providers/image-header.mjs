// Shared bounded image-header inspection; full decoding remains the service boundary.
import { requireCondition as check } from '../errors.mjs';

const checkImage = condition => check(condition, 'Invalid embedded image header or dimensions.', 'VALIDATION_ERROR');
/** Already decoded buffers and random-access base64 readers share one header parser. */
export function imageDimensions(bytes, format) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return readImageDimensions({
        length: bytes.length,
        byte: offset => bytes[offset],
        integer: (offset, length, little) => length === 2 ? view.getUint16(offset, little) : view.getUint32(offset, little),
        ascii: (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length)),
    }, format);
}

export function readImageDimensions(bytes, format) {
    if (format === 'image/png') {
        checkImage(bytes.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes.byte(i) === value) &&
            bytes.integer(8, 4) === 13 && bytes.ascii(12, 4) === 'IHDR');
        return [bytes.integer(16, 4), bytes.integer(20, 4)];
    }
    if (format === 'image/jpeg') {
        checkImage(bytes.length >= 4 && bytes.byte(0) === 255 && bytes.byte(1) === 216);
        let offset = 2;
        while (offset < bytes.length) {
            checkImage(bytes.byte(offset++) === 255);
            while (offset < bytes.length && bytes.byte(offset) === 255) offset++;
            checkImage(offset < bytes.length);
            const marker = bytes.byte(offset++);
            if (marker === 217 || marker === 218) break;
            if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
            checkImage(offset + 2 <= bytes.length);
            const length = bytes.integer(offset, 2);
            checkImage(length >= 2 && offset + length <= bytes.length);
            if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
                checkImage(length >= 8 && bytes.byte(offset + 7) > 0 && length >= 8 + 3 * bytes.byte(offset + 7));
                return [bytes.integer(offset + 5, 2), bytes.integer(offset + 3, 2)];
            }
            offset += length;
        }
        checkImage(false);
    }
    checkImage(bytes.length >= 20 && bytes.ascii(0, 4) === 'RIFF' && bytes.ascii(8, 4) === 'WEBP' &&
        bytes.integer(4, 4, true) + 8 === bytes.length);
    const little24 = offset => bytes.byte(offset) | bytes.byte(offset + 1) << 8 | bytes.byte(offset + 2) << 16;
    for (let offset = 12; offset + 8 <= bytes.length;) {
        const kind = bytes.ascii(offset, 4);
        const length = bytes.integer(offset + 4, 4, true);
        const start = offset + 8;
        checkImage(start + length <= bytes.length);
        if (kind === 'VP8X') {
            checkImage(length === 10);
            return [little24(start + 4) + 1, little24(start + 7) + 1];
        }
        if (kind === 'VP8L') {
            checkImage(length >= 5 && bytes.byte(start) === 47 && (bytes.byte(start + 4) >> 5) === 0);
            return [1 + (bytes.byte(start + 1) | (bytes.byte(start + 2) & 63) << 8),
                1 + (bytes.byte(start + 2) >> 6 | bytes.byte(start + 3) << 2 | (bytes.byte(start + 4) & 15) << 10)];
        }
        if (kind === 'VP8 ') {
            checkImage(length >= 10 && bytes.ascii(start + 3, 3) === '\x9d\x01\x2a');
            return [bytes.integer(start + 6, 2, true) & 16383, bytes.integer(start + 8, 2, true) & 16383];
        }
        offset = start + length + length % 2;
    }
    checkImage(false);
}
