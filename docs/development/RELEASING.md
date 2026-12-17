# Build and verify a package

The npm package includes the Decision Bridge SDK and CLI, TypeScript declarations,
examples and documentation. The build packages the ESM source directly. Tests and
development scripts run from a [source checkout](REPOSITORY_LAYOUT.md).

## Build from source

Use Node.js 22.16 or newer. From the repository root, install the development
dependencies and follow the [browser setup instructions](TESTING.md#real-browser-package-checks)
to install the Playwright browsers.

```text
npm ci --ignore-scripts
npm exec -- playwright install chromium firefox webkit
```

Run the source checks, build the package and test it in the browsers.

```text
npm run check
npm run test:coverage
npm run typecheck
npm run build
npm run test:browser
```

`npm run build` installs the package offline in a temporary project and checks
the installed files, exports, declarations and CLI. After those checks pass, it
writes `release/fayegram-ai-decision-bridge-VERSION.tgz`, where `VERSION` is
the version in `package.json`. Rebuilding the same version replaces that file.

## Verify an existing archive

Use a checkout matching the archive's version and install the dependencies and
browsers as above. Replace `path/to/package.tgz` with the path to your archive.

```text
npm run test:package -- --tarball "path/to/package.tgz"
npm run test:browser -- --tarball "path/to/package.tgz"
```

Both commands use the specified archive. The package check compares installed
files with the checkout. The browser check bundles a consumer with Vite and
runs it in Chromium, Firefox and WebKit. See [Testing](TESTING.md) for the
coverage and scope of each check.
