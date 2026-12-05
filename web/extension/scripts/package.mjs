// Turns the Vite build in dist/build into the two extension packages: dist/chromium and dist/firefox, each with its own
// manifest, plus dist/keeport-connect-<browser>-<version>.zip for the GitHub release.
// The ZIPs are reproducible: the same sources give byte-identical files, which addons.mozilla.org checks.
// Usage: node scripts/package.mjs   (run by "npm run build")
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const build = join(dist, 'build');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

if (!existsSync(join(build, 'popup.html')) || !existsSync(join(build, 'background.js'))) {
  console.error('Run "vite build" first: dist/build is incomplete.');
  process.exit(1);
}

/** The parts of the manifest that are the same in both browsers. */
const base = {
  manifest_version: 3,
  name: 'KeePort Connect',
  short_name: 'KeePort',
  version,
  description: 'Fill and copy logins from your self-hosted KeePort vaults. Decrypted only in your browser.',
  homepage_url: 'https://github.com/madcoda9000/KeePort',
  icons: { 16: 'icon-16.png', 32: 'icon-32.png', 48: 'icon-48.png', 128: 'icon-128.png' },
  action: {
    default_title: 'KeePort Connect',
    default_popup: 'popup.html',
    default_icon: { 16: 'icon-16.png', 32: 'icon-32.png', 48: 'icon-48.png' }
  },
  options_ui: { page: 'options.html', open_in_tab: true },
  // No access to websites in general: a page is reached only with activeTab, after the user opens the popup there.
  permissions: ['storage', 'activeTab', 'scripting', 'idle', 'alarms', 'clipboardWrite'],
  // Asked for at setup, for exactly the KeePort address the user enters.
  optional_host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
  // WebAssembly for Argon2; no other code than the package's own.
  content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }
};

/** Chromium: the service worker keeps no vault; the offscreen document does. */
const chromium = {
  ...base,
  minimum_chrome_version: '116',
  permissions: [...base.permissions, 'offscreen'],
  background: { service_worker: 'background.js', type: 'module' }
};

/** Firefox: the background page has a DOM and holds the vaults itself. */
const firefox = {
  ...base,
  background: { scripts: ['background.js'], type: 'module' },
  browser_specific_settings: {
    gecko: {
      id: 'keeport-connect@madcoda9000.github.io',
      // 140 is the first version that knows data_collection_permissions (and the current ESR).
      strict_min_version: '140.0',
      // KeePort Connect sends nothing to the developer or third parties; it talks only to the user's own KeePort.
      data_collection_permissions: { required: ['none'] }
    }
  }
};

/** One fixed time for every file in the ZIPs, so they do not depend on when or where they were built. */
const FIXED_TIME = new Date('2000-01-01T00:00:00Z');

/**
 * Lists the files below a folder, sorted by code point so the order is the same on every system.
 * @param dir - The folder.
 * @param prefix - The path of the folder inside the package.
 * @returns Paths relative to the package root, with "/" as separator.
 */
function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap(/** Expands one directory entry. @param item - The entry. */ (item) =>
      item.isDirectory() ? listFiles(join(dir, item.name), `${prefix}${item.name}/`) : [`${prefix}${item.name}`])
    .sort(/** Compares by code point. @param a - One path. @param b - The other path. */ (a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Zips a folder reproducibly: sorted names, no folder entries, fixed times and permissions, no extra attributes.
 * @param folder - The folder to pack.
 * @param zip - The ZIP file to write.
 */
function zipReproducibly(folder, zip) {
  const files = listFiles(folder);
  for (const file of files) {
    chmodSync(join(folder, file), 0o644);
    utimesSync(join(folder, file), FIXED_TIME, FIXED_TIME);
  }
  rmSync(zip, { force: true });
  // ZIP stores local time; UTC makes it the same in every time zone.
  execFileSync('zip', ['-qXD', zip, '-@'], { cwd: folder, input: `${files.join('\n')}\n`, env: { ...process.env, TZ: 'UTC' } });
}

for (const [name, manifest] of [['chromium', chromium], ['firefox', firefox]]) {
  const target = join(dist, name);
  rmSync(target, { recursive: true, force: true });
  cpSync(build, target, { recursive: true });
  if (name === 'firefox') rmSync(join(target, 'offscreen.html'), { force: true });
  writeFileSync(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const zip = join(dist, `keeport-connect-${name}-${version}.zip`);
  zipReproducibly(target, zip);
  console.log(`${name}: ${target} and ${zip}`);
}
