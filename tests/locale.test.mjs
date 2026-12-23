// Run with node --experimental-strip-types --test tests/locale.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {isDraftName, resolveLocale} from '../frontend/src/core/i18n.ts';
import {isRestrictedTrack} from '../frontend/src/core/trackEligibility.ts';
import {shouldStartFreshHeroConversation} from '../frontend/src/core/heroSessionIsolation.ts';

test('explicit language takes priority over the browser', () => {
  assert.equal(resolveLocale('en', 'zh-CN'), 'en');
  assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN');
  assert.equal(resolveLocale('unknown', 'zh-Hant'), 'zh-CN');
  assert.equal(resolveLocale(null, 'de-DE'), 'en');
});

test('default chats and criteria survive a language change', () => {
  for (const name of ['新对话', 'New chat']) assert.ok(isDraftName(name));
  assert.equal(isDraftName('我的通勤歌单'), false);
  for (const name of ['新的听感标准', '我的听感标准', 'My filters']) {
    assert.equal(shouldStartFreshHeroConversation({
      stage: 'welcome', criteria: {name}, messages: [], scope_ids: [],
      overrides: {pinned_ids: [], excluded_ids: []}, cutoff_score: 55, cutoff_count: null,
    }), false);
  }
});

test('playback restrictions mean the same thing in both languages', () => {
  for (const error of ['仅试听', 'Preview only.', 'Unavailable due to copyright or removal']) {
    assert.equal(isRestrictedTrack({source: 'netease', error}), true);
  }
  assert.equal(isRestrictedTrack({source: 'netease', error: 'Network error'}), false);
});
