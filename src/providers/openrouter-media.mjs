// Encode OpenRouter media without fetching references or selecting an upstream model.
import { requireCondition as check } from '../errors.mjs';
import { isRecord } from '../validation.mjs';
import { base64ByteLength, embeddedDataUrl } from '../embedded.mjs';
import { validateMediaReference } from '../input.mjs';

const AUDIO_FORMATS = ['wav', 'mp3', 'mpeg', 'm4a', 'mp4', 'aac', 'aiff', 'aif', 'flac', 'ogg', 'opus', 'webm'];
const remote = value => typeof value === 'string' && /^https?:/i.test(value);

function validateUrl(url, kind) {
    if (remote(url)) validateMediaReference(url);
    else embeddedDataUrl(url, kind);
}

export function openRouterInputPart(part) {
    if (part.type === 'text') return part.text;
    const url = part.url ?? part.dataUrl;
    if (part.type === 'image') return { type: 'image_url', image_url: { url, ...(part.detail == null ? {} : { detail: part.detail }) } };
    if (part.type === 'audio') {
        const audio = part.url === undefined ? embeddedDataUrl(part.dataUrl, 'audio') : undefined;
        const format = (audio?.format ?? part.mimeType).slice('audio/'.length).replace(/^x-wav$/, 'wav').replace(/^x-aiff$/, 'aiff');
        return { type: 'input_audio', input_audio: { data: audio?.payload ?? url, format } };
    }
    if (part.type === 'document') return { type: 'file', file: { file_data: url } };
    check(part.type === 'video', 'Unsupported OpenRouter input part.');
    return { type: 'video_url', video_url: { url } };
}

/** Ordered media and nested image parts have a wire shape. Other nested state is application JSON. */
export function validateOpenRouterMedia(request) {
    function visit(value, ordered = false, wholeState = false) {
        if (!value || typeof value !== 'object') return;
        if (value.type === 'image_url') {
            const image = value.image_url;
            check(isRecord(image) && Object.keys(image).every(k => ['url', 'detail'].includes(k)) &&
                (image.detail == null || ['auto', 'low', 'high'].includes(image.detail)), 'Invalid image part.');
            validateUrl(image.url, 'image');
        } else if (ordered && value.type === 'input_audio') {
            const audio = value.input_audio;
            check(isRecord(audio) && Object.keys(audio).every(k => ['data', 'format'].includes(k)) &&
                AUDIO_FORMATS.includes(audio.format), 'Invalid audio part.');
            if (remote(audio.data)) validateMediaReference(audio.data);
            else base64ByteLength(audio.data);
        } else if (ordered && value.type === 'video_url') {
            const video = value.video_url;
            check(isRecord(video) && Object.keys(video).every(k => ['url', 'processing'].includes(k)), 'Invalid video part.');
            validateUrl(video.url, 'video');
        } else if ((ordered || wholeState) && value.type === 'file') {
            const file = value.file;
            check(isRecord(file) && Object.keys(file).every(k => ['file_data', 'filename'].includes(k)) &&
                (file.filename === undefined || typeof file.filename === 'string'), 'Invalid file part.');
            validateUrl(file.file_data, 'document');
        } else {
            Object.values(value).forEach(child => visit(child));
            return;
        }
        check(Object.keys(value).every(k => ['type', value.type].includes(k)), 'Invalid media part fields.');
    }
    if (Array.isArray(request.state)) request.state.forEach(item => visit(item, true));
    else visit(request.state, false, true);
    Object.values(request.questions).forEach(q => visit([q.instructions, q.criteria]));
}
