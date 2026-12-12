/**
 * scripts/run-server-ts.cjs
 *
 * Offline TypeScript runner for SufiPulse server verification scripts.
 * Uses workspace-installed `@swc-node/register` with `@/*` path alias and `server-only` shim
 * so `npm run verify:studio` executes 100% offline with zero external cache dependencies.
 */
const path = require('node:path');
const Module = require('node:module');

const projectRoot = path.resolve(__dirname, '..');
const origResolveFilename = Module._resolveFilename;

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'server-only') {
    return __filename;
  }
  if (request.startsWith('@/')) {
    const mapped = path.join(projectRoot, request.slice(2));
    return origResolveFilename.call(this, mapped, parent, isMain, options);
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};

if (require.main !== module) {
  module.exports = {};
  return;
}

require('@swc-node/register');

const targetScript = process.argv[2];
if (!targetScript) {
  console.error('Usage: node --conditions react-server scripts/run-server-ts.cjs <script.ts>');
  process.exit(1);
}

require(path.resolve(process.cwd(), targetScript));
