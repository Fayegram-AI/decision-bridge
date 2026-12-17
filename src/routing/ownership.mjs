// Ownership uses registrations before readiness, cooldowns, catalog evidence and ranking.
import { canonical, isOpenRouter, ownerOf } from '../model-selection.mjs';

export function matchesBinding(target, id) {
    if (id === undefined) return true;
    if (target.type) {
        try {
            return target.canonical(id) === target.canonical(target.model ?? id);
        } catch { return false; }
    }
    if (target.model === undefined || target.model.trim() === id.trim()) return true;
    const owner = ownerOf(id);
    return !!owner && owner === ownerOf(target.model) && canonical(owner, id) === canonical(owner, target.model);
}

export function ownership(registry, policy, operation, id, permitted) {
    if (!policy || id === undefined) return () => true;
    const targets = policy.candidates.map(key => registry.get(key)).filter(t => t.operation === operation);
    const owner = ownerOf(id);
    // An incompatible factory must stay lazy. Its cached implementation from a
    // different request cannot prove that this registration is OpenRouter-only.
    const canIdentify = target => !target.opaqueRegistration ||
        ((!permitted || permitted.has(target.id)) && matchesBinding(target.opaqueRegistration, id));
    const families = new Set(targets.map(target => {
        if (!canIdentify(target)) return undefined;
        return isOpenRouter(target.type) ? 'openrouter' : target.type;
    }));
    const external = families.size === 1 && families.has('openrouter');
    const mixed = families.size > 1;
    const bound = targets.filter(t => canIdentify(t) && t.model !== undefined && matchesBinding(t, id));
    const apis = new Set(bound.map(t => t.api).filter(Boolean));
    return target => {
        if (!target.type) return true;
        if (owner && !external) return target.type === owner;
        if (apis.size) return apis.has(target.api);
        return !mixed;
    };
}

export function ambiguousApis(registry, verified, request) {
    if (request.model === undefined) return false;
    const families = new Set(verified.map(id => registry.get(id))
        .filter(t => isOpenRouter(t.type)).map(t => t.api));
    return families.size > 1;
}

export function constraintType(registry, policy, operation, call, id) {
    if (call.route !== 'auto') return registry.get(call.route).type;
    const accepts = ownership(registry, policy, operation, id, call.candidates && new Set(call.candidates));
    const types = policy.candidates.map(key => registry.get(key))
        .filter(t => t.operation === operation && t.type && accepts(t) && matchesBinding(t, id)).map(t => t.type);
    return types.every(isOpenRouter) && types.length ? 'openrouter' : ownerOf(id) ?? types[0];
}
