// Validate the two public spellings independently. Only the Gemini encoder maps them.
import { requireCondition as check } from './errors.mjs';

export function pageOptions(options, native = false) {
    const names = native ? ['start_page', 'end_page', 'content_layers'] : ['startPage', 'endPage', 'contentLayers'];
    check(options && typeof options === 'object' && !Array.isArray(options) &&
        Object.keys(options).length && Object.keys(options).every(key => names.includes(key)), 'Invalid PDF page options.');
    const [start, end, layers] = names.map(key => Object.hasOwn(options, key) ? options[key] : undefined);
    check([start, end].every(value => value === undefined || Number.isSafeInteger(value) && value > 0)
        && (end === undefined || end >= (start ?? 1)), 'PDF pages must be positive, inclusive and ordered.');
    check(layers === undefined || Array.isArray(layers) && layers.length > 0 &&
        new Set(layers).size === layers.length && layers.every(layer => ['page_image', 'page_text'].includes(layer)),
    'Invalid PDF content layers.');
    return { ...(start === undefined ? {} : { start_page: start }), ...(end === undefined ? {} : { end_page: end }),
        ...(layers === undefined ? {} : { content_layers: layers }) };
}
