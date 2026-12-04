// Validate the native asset envelope and bytes; OpenRouter interprets references.
import { requireCondition as check } from '../errors.mjs';
import { isRecord } from '../validation.mjs';
import { base64ByteLength } from '../embedded.mjs';
import { readImageDimensions } from './image-header.mjs';
import { mediaBytes } from './media-binary.mjs';

export function validateOpenRouterAssets(request, { extraction = false } = {}) {
    if (request.assets === undefined) return;
    check(isRecord(request.assets), 'assets must be an object.');
    for (const [reference, asset] of Object.entries(request.assets)) {
        check(reference.trim(), 'Asset references must be nonempty.');
        check(isRecord(asset) && Object.keys(asset).every(k => ['type', 'format', 'data_base64'].includes(k)), 'Invalid asset fields.');
        const bytes = base64ByteLength(asset.data_base64);
        if (asset.format === 'pdf') {
            check(extraction && (asset.type === undefined || asset.type === 'document'), 'PDF assets require extraction.');
            check(atob(asset.data_base64.slice(0, 8)).startsWith('%PDF-'), 'PDF assets require a PDF file.');
        } else {
            check((asset.type === undefined || asset.type === 'image') && (['png', 'jpg', 'jpeg'].includes(asset.format) ||
                extraction && asset.format === 'webp'), 'Invalid image asset.');
            const mime = asset.format === 'jpg' ? 'image/jpeg' : 'image/' + asset.format;
            const [width, height] = readImageDimensions(mediaBytes(asset.data_base64, bytes), mime);
            check(width > 0 && height > 0, 'Images require positive dimensions.');
        }
    }
}
