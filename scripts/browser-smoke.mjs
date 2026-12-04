import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'vite';
import { npmCommand } from './toolchain.mjs';
import { dispatchCounts, engines, verifyReport } from './browser/report.mjs';
import { serveBundle } from './browser/server.mjs';

const browsers = { chromium, firefox, webkit };
const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--tarball' && args[1]),
    'Usage: npm run test:browser -- [--tarball PATH]');
const tarball = args.length ? resolve(args[1]) : join(root, 'release', `fayegram-ai-decision-bridge-${pkg.version}.tgz`);
assert(existsSync(tarball), `Missing archive ${tarball}. Run npm run build or supply --tarball PATH.`);

async function exerciseEngine(name, server) {
    const result = { version: null, errors: [], scenarios: {} };
    let browser;
    try {
        browser = await browsers[name].launch({ headless: true });
        result.version = browser.version();
        const page = await browser.newPage();
        page.on('pageerror', error => result.errors.push(error.message));
        await page.goto(server.origin);
        await page.waitForFunction(() => typeof window.runPackageScenario === 'function', undefined, { timeout: 30000 });
        for (const [scenario, expectedCalls] of Object.entries(dispatchCounts)) {
            const before = server.requests();
            try {
                // Returning immediately lets Playwright bound the wait even for a stalled worker.
                await page.evaluate(name => {
                    window.packageOutcome = null;
                    Promise.resolve().then(() => window.runPackageScenario(name)).then(
                        () => { window.packageOutcome = { ok: true }; },
                        error => { window.packageOutcome = { ok: false, message: String(error?.message ?? error) }; },
                    );
                }, scenario);
                await page.waitForFunction(() => window.packageOutcome !== null, undefined, { timeout: 30000 });
                const outcome = await page.evaluate(() => window.packageOutcome);
                assert.equal(outcome.ok, true, outcome.message);
                assert.equal(server.requests() - before, expectedCalls, 'Unexpected number of HTTP dispatches');
                result.scenarios[scenario] = { ok: true };
            } catch (error) {
                result.scenarios[scenario] = { ok: false, message: error.message };
                break;
            }
        }
    } catch (error) { result.errors.push(error.message); }
    finally { await browser?.close(); }
    return result;
}

const consumer = mkdtempSync(join(tmpdir(), 'decision browser '));
try {
    cpSync(new URL('./browser/consumer/', import.meta.url), consumer, { recursive: true });
    writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'browser-consumer', private: true, type: 'module' }));
    // Install the exact bytes identified in the report, independently of later changes to the source path.
    const archive = readFileSync(tarball);
    const sha256 = createHash('sha256').update(archive).digest('hex');
    writeFileSync(join(consumer, 'candidate.tgz'), archive);
    const npm = npmCommand();
    const installed = spawnSync(npm.command, [...npm.prefix, 'install', '--offline', '--ignore-scripts',
        '--no-audit', '--no-fund', './candidate.tgz'], { cwd: consumer, encoding: 'utf8', timeout: 120000 });
    assert.equal(installed.status, 0, `Consumer install failed: ${installed.error ?? installed.stderr}`);
    const manifest = JSON.parse(readFileSync(join(consumer, 'node_modules', pkg.name, 'package.json'), 'utf8'));
    assert.equal(manifest.name, pkg.name);
    if (args.length === 0) {
        assert.equal(manifest.version, pkg.version,
            `Default archive contains ${manifest.version}; expected ${pkg.version}. Run npm run build.`);
    }
    console.log(`Testing ${manifest.name}@${manifest.version} SHA-256 ${sha256}`);
    await build({ root: consumer, configFile: false, envDir: false, worker: { format: 'es' } });
    const server = await serveBundle(join(consumer, 'dist'));
    try {
        const report = {};
        for (const name of engines) report[name] = await exerciseEngine(name, server);
        console.log(JSON.stringify(report, null, 2));
        verifyReport(report);
        console.log(`Passed ${engines.length * Object.keys(dispatchCounts).length} browser scenarios.`);
    } finally { await server.close(); }
} finally { rmSync(consumer, { recursive: true, force: true }); }
