import assert from 'node:assert/strict';
import test from 'node:test';
import texts from '../i18n/manifest.ts';

/** Checks the texts that go into _locales: the browsers' limits and that the name is the same everywhere. */
test('manifest texts fit the stores in every language', () => {
  for (const [language, catalog] of Object.entries(texts)) {
    assert.equal(catalog.extName, 'KeePort Connect', `${language}: the name stays the same`);
    assert.ok(catalog.extDescription.length <= 132, `${language}: the Chrome Web Store allows 132 characters, got ${catalog.extDescription.length}`);
    assert.ok(catalog.extShortName.length <= 12, `${language}: short name for small spaces`);
    for (const key of ['commandFill', 'commandPopup']) assert.ok(catalog[key].length > 0 && catalog[key].length <= 100, `${language}.${key}`);
  }
});
