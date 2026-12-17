// Per-router discovery. Only explicit input modalities are evidence for selection.
import { abortError, withSignal } from '../async.mjs';
import { routingModelCards, sameOpenRouterCatalog } from '../providers/openrouter-shared.mjs';

const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;
const RETRY_MS = 30000;
const inputs = new Set(['text', 'image', 'audio', 'video', 'file']);

function indexModels(models, endpoint) {
    const index = new Map();
    for (const card of models) {
        const values = card.architecture?.input_modalities;
        const paths = endpoint === 'decisions' ? ['/api/v1/decisions', '/api/alpha/decisions'] : ['/api/alpha/extractions', '/api/v1/decisions'];
        const usable = (card.endpoints === undefined || Array.isArray(card.endpoints) && paths.some(path => card.endpoints.includes(path))) &&
            Array.isArray(values) && values.length > 0 && values.every(value => typeof value === 'string' && value.trim());
        const modalities = usable ? new Set(values) : undefined;
        const previous = index.get(card.id);
        if (!index.has(card.id)) index.set(card.id, modalities);
        else if (!previous || !modalities || previous.size !== modalities.size ||
            [...previous].some(value => !modalities.has(value))) index.set(card.id, undefined);
    }
    return index;
}

// Legacy instruction and rubric values may embed media. The surrounding
// choice/score containers are part of the schema and do not imply media.
const structured = value => value !== null && typeof value === 'object';
function opaqueQuestion(question) {
    return structured(question.instructions) || Object.values(question.criteria ?? {}).some(structured) ||
        (question.options ?? question.levels ?? []).some(item => structured(item.description));
}

function comparison(view, model, required, opaque) {
    const advertised = view.models?.get(model);
    if (!advertised || !required.length) return 'unknown';
    if (required.every(value => advertised.has(value))) return opaque ? 'unknown' : 'match';
    // A new label may describe an input we cannot map. Stale omissions are inconclusive.
    if (view.freshness === 'stale' || [...advertised].some(value => !inputs.has(value))) return 'unknown';
    return 'mismatch';
}

function read(group, ttlMs) {
    const now = Date.now();
    const freshness = !group?.models ? 'missing' : now < group.updated + ttlMs ? 'fresh' : 'stale';
    return { models: group?.models, freshness, due: freshness !== 'fresh' && now >= (group?.retryAt ?? 0) };
}

async function refresh(group, signal, ttlMs) {
    if (signal.aborted) throw abortError();
    const current = read(group, ttlMs);
    if (!current.due) return current;
    if (!group.pending) {
        const controller = new AbortController();
        const pending = { controller, waiters: 0 };
        group.pending = pending;
        pending.promise = Promise.resolve().then(async () => {
            try {
                const models = await routingModelCards(group.provider, group.endpoint, controller.signal);
                const index = indexModels(models, group.endpoint);
                if (!controller.signal.aborted) {
                    group.models = index;
                    group.updated = Date.now();
                    group.retryAt = 0;
                }
            } catch {
                if (!controller.signal.aborted) group.retryAt = Date.now() + RETRY_MS;
            } finally {
                if (group.pending === pending) group.pending = undefined;
            }
            return read(group, ttlMs);
        });
    }
    const pending = group.pending;
    pending.waiters++;
    try {
        return await withSignal(pending.promise, signal);
    } finally {
        pending.waiters--;
        if (!pending.waiters && group.pending === pending) {
            group.pending = undefined;
            pending.controller.abort();
        }
    }
}

/** Re-rank only the available OpenRouter subset, including during failover. */
export function preferredCandidates(report, ids = report.verified) {
    if (!report.ranks?.size) return ids;
    const highest = Math.max(...ids.map(id => report.ranks.get(id) ?? 0));
    return ids.filter(id => !report.ranks.has(id) || report.ranks.get(id) === highest);
}

export function openRouterCatalog(registry, policy, operation) {
    if (!policy || policy.openRouterCatalog === false) return undefined;
    const ttlMs = policy.openRouterCatalog?.ttlMs ?? DEFAULT_TTL_MS;
    const endpoint = operation === 'decision' ? 'decisions' : 'extractions';
    const groups = [];
    const sources = new WeakMap();

    function groupFor(source, create = false) {
        let group = sources.get(source) ?? groups.find(item => sameOpenRouterCatalog(item.provider, source));
        if (!group && create) {
            group = { provider: source, endpoint };
            groups.push(group);
        }
        if (group) sources.set(source, group);
        return group;
    }

    function requiredInputs(report, request) {
        // Legacy structured state is opaque and can itself contain native media.
        if (request.state !== undefined && typeof request.state !== 'string') return [];
        return report.facts.modalities.map(value => value === 'document' ? 'file' : value);
    }

    return {
        // Acquire once per group per ticket, even if a cooldown expires during selection.
        async acquire(report, request, snapshots, signal) {
            if (request.model !== undefined || !requiredInputs(report, request).length) return false;
            const needed = new Set();
            for (const id of report.verified) {
                const source = registry.get(id).catalogSource;
                if (!source) continue;
                const group = groupFor(source, true);
                if (!snapshots.has(group)) needed.add(group);
            }
            await Promise.all([...needed].map(async group => {
                snapshots.set(group, await refresh(group, signal, ttlMs));
            }));
            return needed.size > 0;
        },
        apply(report, request, snapshots) {
            if (request.model !== undefined) return;
            const required = requiredInputs(report, request);
            const opaque = Object.values(request.questions ?? {}).some(opaqueQuestion);
            report.ranks = new Map();
            for (const item of report.entries) {
                if (item.status !== 'eligible') continue;
                const source = registry.get(item.id).catalogSource;
                if (!source) continue;
                const group = groupFor(source);
                const view = snapshots?.get(group) ?? read(group, ttlMs);
                const model = (item.model ?? source.defaultModel)?.trim();
                const result = comparison(view, model, required, opaque);
                item.catalog = { freshness: view.freshness, inputs: result };
                if (!snapshots && required.length && view.due) report.refreshDue = true;
                if (result === 'mismatch') {
                    item.status = 'unsupported';
                    item.code = 'UNSUPPORTED_CAPABILITY';
                } else {
                    const rank = result === 'match' ? (view.freshness === 'fresh' ? 2 : 1) : 0;
                    report.ranks.set(item.id, rank);
                }
            }
            report.verified = report.entries.filter(item => item.status === 'eligible').map(item => item.id);
        },
    };
}
