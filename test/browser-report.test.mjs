import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchCounts, engines, verifyReport } from '../scripts/browser/report.mjs';

test('browser verification rejects a missing scenario even when all reported checks passed', () => {
    const report = Object.fromEntries(engines.map(name => [name, {
        version: 'fixture', errors: [], scenarios: Object.fromEntries(Object.keys(dispatchCounts).map(key => [key, { ok: true }])),
    }]));
    verifyReport(report);
    delete report.webkit.scenarios.worker;
    assert.throws(() => verifyReport(report), /webkit: incomplete scenario report/);
});
