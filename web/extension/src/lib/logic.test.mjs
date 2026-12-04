import assert from 'node:assert/strict';
import test from 'node:test';
import { compareMatches, matchSite } from './match.ts';
import { normalizeServerUrl, withDefaults } from './settings.ts';
import { parseVaultList } from './webdav.ts';

/** Checks the site matching that decides which entries may be filled on a page. */
test('matches by registrable domain and refuses look-alike domains', () => {
  assert.deepEqual(matchSite('https://github.com/login', 'https://github.com'), { kind: 'exact', insecurePage: false });
  assert.deepEqual(matchSite('https://gist.github.com/', 'https://github.com'), { kind: 'subdomain', insecurePage: false });
  assert.deepEqual(matchSite('https://accounts.google.com/', 'https://mail.google.com'), { kind: 'domain', insecurePage: false });
  assert.deepEqual(matchSite('https://github.com/', 'github.com'), { kind: 'exact', insecurePage: false }, 'entry without scheme');
  assert.equal(matchSite('https://github.com.evil.example/login', 'https://github.com'), null, 'phishing domain');
  assert.equal(matchSite('https://evilgithub.com/', 'https://github.com'), null, 'similar name');
  assert.equal(matchSite('https://example.co.uk/', 'https://other.co.uk'), null, 'public suffix is not a shared domain');
  assert.equal(matchSite('https://alice.github.io/', 'https://bob.github.io'), null, 'private suffix (github.io) separates users');
  assert.deepEqual(matchSite('http://github.com/login', 'https://github.com'), { kind: 'exact', insecurePage: true }, 'http page');
  assert.equal(matchSite('chrome://settings', 'https://github.com'), null);
  assert.equal(matchSite('https://github.com', ''), null);
});

/** Checks IP addresses and names without a dot, which must match exactly including the port. */
test('IP addresses and local names match only exactly', () => {
  assert.deepEqual(matchSite('http://192.168.1.1/', 'http://192.168.1.1'), { kind: 'exact', insecurePage: false });
  assert.equal(matchSite('http://192.168.1.1:8080/', 'http://192.168.1.1'), null, 'other port');
  assert.equal(matchSite('http://192.168.1.2/', 'http://192.168.1.1'), null);
  assert.deepEqual(matchSite('https://nas:5001/', 'https://nas:5001/'), { kind: 'exact', insecurePage: false });
  assert.equal(matchSite('https://nas:5000/', 'https://nas:5001/'), null);
  assert.equal(matchSite('https://router/', 'https://nas'), null);
});

/** Checks the order of matches: exact before subdomain before domain, then by title. */
test('sorts matches by quality and title', () => {
  const sorted = [
    { title: 'b', match: 'domain' },
    { title: 'z', match: 'exact' },
    { title: 'a', match: 'subdomain' },
    { title: 'a', match: 'exact' }
  ].sort(compareMatches);
  assert.deepEqual(sorted.map((e) => `${e.match}:${e.title}`), ['exact:a', 'exact:z', 'subdomain:a', 'domain:b']);
});

/** Checks that only HTTPS addresses are accepted, apart from localhost. */
test('accepts HTTPS addresses and refuses plain HTTP', () => {
  assert.deepEqual(normalizeServerUrl('https://vault.example.com/some/path?x=1'), { origin: 'https://vault.example.com' });
  assert.deepEqual(normalizeServerUrl('vault.example.com:8443'), { origin: 'https://vault.example.com:8443' });
  assert.deepEqual(normalizeServerUrl('http://localhost:5921'), { origin: 'http://localhost:5921' });
  assert.deepEqual(normalizeServerUrl('http://127.0.0.1:5921'), { origin: 'http://127.0.0.1:5921' });
  assert.deepEqual(normalizeServerUrl('http://192.168.1.20:8080'), { problem: 'insecure' });
  assert.deepEqual(normalizeServerUrl('ftp://example.com'), { problem: 'invalid' });
  assert.deepEqual(normalizeServerUrl('https://user:pw@example.com'), { problem: 'invalid' });
  assert.deepEqual(normalizeServerUrl('  '), { problem: 'empty' });
});

/** Checks that stored numbers are kept in their ranges. */
test('keeps lock and clipboard times in range', () => {
  assert.equal(withDefaults({}).lockMinutes, 15);
  assert.equal(withDefaults({ lockMinutes: 0 }).lockMinutes, 1);
  assert.equal(withDefaults({ lockMinutes: 99999 }).lockMinutes, 1440);
  assert.equal(withDefaults({ clipboardSeconds: -5 }).clipboardSeconds, 0);
  assert.equal(withDefaults({ clipboardSeconds: 'x' }).clipboardSeconds, 30);
});

/** Checks reading the vault files from a WebDAV PROPFIND answer. */
test('reads vault names from PROPFIND', () => {
  const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
    <d:response><d:href>/webdav/</d:href></d:response>
    <d:response><d:href>/webdav/family.kdbx</d:href></d:response>
    <d:response><D:href>/webdav/Team%20ops.kdbx</D:href></d:response>
    <d:response><d:href>/webdav/notes.txt</d:href></d:response>
  </d:multistatus>`;
  assert.deepEqual(parseVaultList(xml), ['family.kdbx', 'Team ops.kdbx']);
});
