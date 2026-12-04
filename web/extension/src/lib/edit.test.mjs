import assert from 'node:assert/strict';
import test from 'node:test';
import * as kdbxweb from 'kdbxweb';
import { applyChange, findEntry, listFolders, readDraft } from './edit.ts';

/** Creates an empty test database with one folder and one entry. */
async function sampleDb() {
  const credentials = new kdbxweb.KdbxCredentials(kdbxweb.ProtectedValue.fromString('test'));
  await credentials.ready;
  const db = kdbxweb.Kdbx.create(credentials, 'Test');
  const work = db.createGroup(db.getDefaultGroup(), 'Work');
  db.createGroup(work, 'Cloud');
  db.createRecycleBin();
  const entry = db.createEntry(db.getDefaultGroup());
  entry.fields.set('Title', 'GitHub');
  entry.fields.set('UserName', 'anna');
  entry.fields.set('Password', kdbxweb.ProtectedValue.fromString('old password'));
  entry.fields.set('URL', 'https://github.com');
  entry.fields.set('Notes', '');
  entry.fields.set('Custom', 'kept');
  return { db, entry, work };
}

const draft = (patch = {}) => ({ title: 'GitHub', username: 'anna', password: 'old password', url: 'https://github.com', notes: '', otp: '', ...patch });

/** Checks creating an entry in a chosen folder with a protected password and a TOTP secret in KeePassXC format. */
test('creates an entry with protected password and TOTP', async () => {
  const { db, work } = await sampleDb();
  const id = applyChange(db, { kind: 'create', groupId: work.uuid.id, draft: draft({ title: 'Mail', password: 'secret', otp: 'JBSWY3DPEHPK3PXP' }) });
  const entry = findEntry(db, id);
  assert.equal(entry.parentGroup, work);
  assert.ok(entry.fields.get('Password') instanceof kdbxweb.ProtectedValue);
  assert.match(readDraft(entry).otp, /^otpauth:\/\/totp\/Mail\?secret=JBSWY3DPEHPK3PXP/);
  assert.throws(() => applyChange(db, { kind: 'create', groupId: null, draft: draft({ otp: 'not a secret!' }) }), { code: 'invalid_totp' });
});

/** Checks editing: the old state goes to the history, untouched fields stay, an empty TOTP removes it. */
test('edits an entry and keeps the previous state in its history', async () => {
  const { db, entry } = await sampleDb();
  entry.fields.set('otp', kdbxweb.ProtectedValue.fromString('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP'));
  const base = readDraft(entry);
  applyChange(db, { kind: 'update', id: entry.uuid.id, base, draft: { ...base, password: 'new password', otp: '' } });
  assert.equal(readDraft(entry).password, 'new password');
  assert.equal(entry.fields.get('otp'), undefined, 'TOTP removed');
  assert.equal(entry.fields.get('Custom'), 'kept', 'other fields untouched');
  assert.equal(entry.history.length, 1);
  assert.equal(entry.history[0].fields.get('Password').getText(), 'old password');
});

/** Checks that an edit is refused when the entry changed meanwhile, and that the history keeps the vault's limit. */
test('refuses an edit of an entry changed elsewhere and trims the history', async () => {
  const { db, entry } = await sampleDb();
  const base = readDraft(entry);
  entry.fields.set('UserName', 'changed elsewhere');
  assert.throws(() => applyChange(db, { kind: 'update', id: entry.uuid.id, base, draft: { ...base, password: 'x' } }), { code: 'entry_conflict' });
  assert.throws(() => applyChange(db, { kind: 'update', id: 'missing', base, draft: base }), { code: 'entry_conflict' });

  db.meta.historyMaxItems = 2;
  for (let i = 0; i < 4; i += 1) {
    const current = readDraft(entry);
    applyChange(db, { kind: 'update', id: entry.uuid.id, base: current, draft: { ...current, password: `p${i}` } });
  }
  assert.equal(entry.history.length, 2, 'history limited to the vault setting');
});

/** Checks the folder list for new entries: paths, no recycle bin. */
test('lists folders without the recycle bin', async () => {
  const { db } = await sampleDb();
  assert.deepEqual(listFolders(db).map((f) => f.path), ['', 'Work', 'Work / Cloud']);
});
