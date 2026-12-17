// Execution refreshes may expose lazy targets skipped by an earlier cooldown.
import { abortError } from '../async.mjs';
import { catalogCanChangeChoice, eligible } from './eligibility.mjs';

export function candidateDiagnostics(report) {
    return report.entries.map(({ id, status, code, modelSupport, catalog }) => ({
        id, status, ...(code && { code }), ...(modelSupport && { modelSupport }), ...(catalog && { catalog }),
    }));
}

// Only execution acquires catalog evidence. Batch preparation remains entirely local.
export async function executionEligibility(ticket, state, signal) {
    const direct = ticket.requestedRoute === 'auto' ? undefined : ticket.requestedRoute;
    const snapshots = !direct && state.catalog ? ticket.snapshots ??= new Map() : undefined;
    const report = await refreshEligibility(state, ticket.request, ticket.call, signal, { direct, snapshots, admitted: ticket.recovery ?? ticket.report.admitted, lock: ticket.lock });
    ticket.diagnostics.candidates = candidateDiagnostics(report);
    return report;
}

/** Run inside the caller's work budget; inspection remains synchronous and offline. */
export async function refreshEligibility(state, request, call, signal, { direct, snapshots, admitted, lock } = {}) {
    const { registry, policy, operation, cooldowns } = state;
    while (true) {
        if (signal.aborted) throw abortError();
        const report = eligible(registry, policy, request, operation, call, cooldowns, { direct, admitted, lock });
        const pending = [...report.verified, ...report.provisional].filter(id => !registry.get(id).isInitialized());
        if (!pending.length) {
            if (snapshots) {
                // Recheck availability after waiting for discovery, using the pinned snapshot.
                if ((policy.failover || catalogCanChangeChoice(registry, policy, report)) &&
                    await state.catalog.acquire(report, request, snapshots, signal)) continue;
                state.catalog.apply(report, request, snapshots);
            }
            return report;
        }
        for (const id of pending) {
            if (signal.aborted) throw abortError();
            await registry.get(id).initialize(signal);
        }
        // Successful initialization is cached, bounding progress by the registry size.
        // Recheck capabilities and any cooldowns that expired while factories ran.
    }
}
