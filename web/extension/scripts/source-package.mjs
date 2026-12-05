// Writes dist/keeport-connect-source-<version>.zip, the source code addons.mozilla.org asks for: web/extension and
// web/shared as committed (git archive of HEAD, so nothing local slips in), the licence, and BUILD.md at the top.
// Usage: node scripts/source-package.mjs   (from web/extension, in a git checkout)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/**
 * Runs git in the repository and returns its output.
 * @param args - The arguments.
 */
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

const repo = git('rev-parse', '--show-toplevel').trim();
const paths = ['web/extension', 'web/shared', 'LICENSE'];
if (git('status', '--porcelain', '--', ...paths.map(/** Makes a path absolute. @param p - The path. */ (p) => join(repo, p))).trim()) {
  console.warn('Note: uncommitted changes in web/extension or web/shared are not part of the source package.');
}

const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
const zip = join(dist, `keeport-connect-source-${version}.zip`);
execFileSync('git', [
  'archive', '--format=zip', `--prefix=keeport-connect-source-${version}/`,
  `--add-file=${join(root, 'BUILD.md')}`, '-o', zip, 'HEAD', '--',
  // The store texts and images are not needed to build the extension.
  ...paths, ':(exclude)web/extension/store'
], { cwd: repo });
console.log(`source: ${zip}`);
