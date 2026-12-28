import assert from 'node:assert/strict';
import test from 'node:test';
import { entryForShortcut, pickFrame } from './frames.ts';

/**
 * A probe result as the injected function reports it.
 * @param url - The frame's address.
 * @param fields - Which fields it has.
 * @param frames - The frames it shows.
 */
function probe(url, fields = {}, frames = []) {
  return { url, area: 400 * 300, hasPassword: false, hasUser: false, hasOtp: false, hasTypedPassword: false, frames, ...fields };
}

/** Checks which frame gets the login. */
test('fills the top document first, then a fitting frame, never a foreign one', () => {
  const top = probe('https://portal.example.com/', { hasPassword: true });
  assert.deepEqual(pickFrame([{ frameId: 0, probe: top }], 'https://portal.example.com', 'login'), { kind: 'frame', frameId: 0, match: 'exact' });

  const page = probe('https://shop.example.com/', {}, [{ src: 'https://shop.example.com/login', area: 120000 }]);
  const same = probe('https://shop.example.com/login', { hasPassword: true, hasUser: true });
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }, { frameId: 7, probe: same }], 'https://shop.example.com', 'login'),
    { kind: 'frame', frameId: 7, match: 'exact' }, 'same-origin login frame');

  const foreign = probe('https://login.attacker.example/', { hasPassword: true });
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }, { frameId: 9, probe: foreign }], 'https://shop.example.com', 'login'),
    { kind: 'none', embedded: true }, 'a frame of another site never gets the values');

  const tiny = probe('https://shop.example.com/login', { hasPassword: true }, []);
  tiny.area = 50 * 20;
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }, { frameId: 3, probe: tiny }], 'https://shop.example.com', 'login'),
    { kind: 'none', embedded: true }, 'invisible frames are ignored');
});

/** Checks that the largest of several fitting frames wins and the match kind is reported. */
test('takes the largest fitting frame and reports how well it fits', () => {
  const page = probe('https://www.example.com/');
  const small = probe('https://www.example.com/a', { hasUser: true });
  small.area = 200 * 100;
  const big = probe('https://auth.example.com/b', { hasPassword: true });
  big.area = 600 * 500;
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }, { frameId: 1, probe: small }, { frameId: 2, probe: big }], 'https://www.example.com', 'login'),
    { kind: 'frame', frameId: 2, match: 'domain' });
});

/** Checks the question for a login frame of another site the extension cannot reach yet. */
test('asks for access to a fitting login frame it cannot reach', () => {
  const page = probe('https://intranet.example.com/', {}, [{ src: 'https://login.microsoftonline.com/common/oauth2', area: 200000 }]);
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }], 'https://login.microsoftonline.com', 'login'),
    { kind: 'needs-access', origin: 'https://login.microsoftonline.com/*', host: 'login.microsoftonline.com' });
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }], 'https://intranet.example.com', 'login'),
    { kind: 'none', embedded: true }, 'a frame that does not fit the entry is not offered');
  assert.deepEqual(pickFrame([{ frameId: 0, probe: page }], 'https://login.microsoftonline.com', 'read'),
    { kind: 'none', embedded: true }, 'taking a login never asks for another site');
});

/** Checks one-time codes: a code field in a frame wins, otherwise the focused field of the top document. */
test('puts a one-time code into the code field, wherever it is', () => {
  const page = probe('https://bank.example.com/');
  const code = probe('https://bank.example.com/2fa', { hasOtp: true });
  assert.equal(pickFrame([{ frameId: 0, probe: page }, { frameId: 4, probe: code }], 'https://bank.example.com', 'totp').frameId, 4);
  assert.equal(pickFrame([{ frameId: 0, probe: page }], 'https://bank.example.com', 'totp').frameId, 0, 'focused field as before');
});

/** Checks which entry the keyboard shortcut fills on its own. */
test('the shortcut fills only one clear, safe match', () => {
  const entry = (id, match, insecurePage = false) => ({ vault: 'v', id, title: id, username: '', url: '', path: '', hasTotp: false, hasPassword: true, writable: true, match, insecurePage });
  assert.equal(entryForShortcut([]), null, 'nothing fits');
  assert.equal(entryForShortcut([entry('a', 'exact')])?.id, 'a');
  assert.equal(entryForShortcut([entry('a', 'exact'), entry('b', 'subdomain')])?.id, 'a', 'one best match');
  assert.equal(entryForShortcut([entry('a', 'exact'), entry('b', 'exact')]), null, 'two equal matches: choose in the popup');
  assert.equal(entryForShortcut([entry('a', 'exact', true)]), null, 'http page for an https entry: ask in the popup');
  assert.equal(entryForShortcut([entry('a', 'domain')]), null, 'only the same registrable domain: ask in the popup');
});
