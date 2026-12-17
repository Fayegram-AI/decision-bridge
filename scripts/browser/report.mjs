import assert from 'node:assert/strict';

export const engines = ['chromium', 'firefox', 'webkit'];
// Each scenario has an independent expected number of loopback inference requests.
export const dispatchCounts = {
    page: 0, worker: 0, nativeFetchDefault: 1, nativeFetchInjected: 1, redirectRefusal: 1, foreignRequest: 1,
    foreignSignal: 1, foreignResponse: 0, foreignCancellation: 0, invalidInputs: 0, sharedCatalog: 0,
};

export function verifyReport(report) {
    assert.deepEqual(Object.keys(report).sort(), [...engines].sort(), 'Incomplete browser engine report');
    for (const name of engines) {
        const { version, errors, scenarios } = report[name];
        assert.deepEqual(errors, [], `${name}: ${errors.join(', ')}`);
        assert.ok(version, `${name}: missing browser version`);
        for (const [scenario, outcome] of Object.entries(scenarios)) {
            assert.equal(outcome.ok, true, `${name}/${scenario}: ${outcome.message ?? 'missing success'}`);
        }
        assert.deepEqual(Object.keys(scenarios).sort(), Object.keys(dispatchCounts).sort(), `${name}: incomplete scenario report`);
    }
}
