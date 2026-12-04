import { requireCondition as check } from '../errors.mjs';
import { base64ByteLength } from '../embedded.mjs';
import { isRecord } from '../validation.mjs';
import { readImageDimensions } from './image-header.mjs';
import { mediaBytes } from './media-binary.mjs';

const FORMATS = ['image/png', 'image/jpeg', 'image/webp'];
/** Validate embedded encoding and, when requested, inspect the image header. */
export function validateCloudflareImages(images, { checkBytes, checkHeader = true, allowRotation = false } = {}) {
    check(Array.isArray(images), 'Cloudflare images must be an array.');
    for (const image of images) {
        let format, payload;
        if (typeof image === 'string') {
            const prefix = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(image);
            check(prefix, 'Cloudflare requires embedded PNG, JPEG, or WebP images.');
            format = prefix[1].toLowerCase();
            payload = image.slice(prefix[0].length);
        } else {
            check(isRecord(image) && Object.keys(image).every(key => key === 'content_type' || key === 'base64' || allowRotation && key === 'rotation') &&
                Object.hasOwn(image, 'content_type') && Object.hasOwn(image, 'base64') &&
                FORMATS.includes(image.content_type) && typeof image.base64 === 'string',
            'Cloudflare image objects require content_type and base64.');
            if (Object.hasOwn(image, 'rotation')) check([0, 90, 180, 270].includes(image.rotation), 'Invalid clockwise image rotation.');
            format = image.content_type;
            payload = image.base64;
        }
        const size = base64ByteLength(payload);
        checkBytes?.(size);
        if (!checkHeader) continue;
        const [width, height] = readImageDimensions(mediaBytes(payload, size), format);
        check(width > 0 && height > 0,
            'Cloudflare images must have positive dimensions.');
    }
}
