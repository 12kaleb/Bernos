import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTeamInviteUrl,
  evaluatePasswordPolicy,
  extractInviteTokenFromSearch,
  formatTeamInviteMessage,
  validatePasswordSetInputs,
} from './passwordPolicy';

describe('passwordPolicy & team invite helpers', () => {
  it('flags empty and weak passwords with unmet rules', () => {
    const emptyEval = evaluatePasswordPolicy('', 'maya@bernos.studio');
    assert.equal(emptyEval.isValid, false);
    assert.equal(emptyEval.strengthLabel, 'EMPTY');
    assert.equal(emptyEval.passedCount, 0);

    const shortEval = evaluatePasswordPolicy('Ab1!short', 'maya@bernos.studio');
    assert.equal(shortEval.isValid, false);
    assert.equal(
      shortEval.rules.find((r) => r.id === 'minLength')?.met,
      false
    );

    const missingSpecial = evaluatePasswordPolicy(
      'BernosStudio2026',
      'maya@bernos.studio'
    );
    assert.equal(missingSpecial.isValid, false);
    assert.equal(
      missingSpecial.rules.find((r) => r.id === 'special')?.met,
      false
    );

    const hasSpaces = evaluatePasswordPolicy(
      'Studio Pass!2026',
      'maya@bernos.studio'
    );
    assert.equal(hasSpaces.isValid, false);
    assert.equal(hasSpaces.rules.find((r) => r.id === 'noSpaces')?.met, false);

    const containsHandle = evaluatePasswordPolicy(
      'Maya!Studio2026',
      'maya.lin@bernos.studio'
    );
    assert.equal(containsHandle.isValid, false);
    assert.equal(
      containsHandle.rules.find((r) => r.id === 'notEmailHandle')?.met,
      false
    );
  });

  it('passes strong passwords and validates matching confirmation', () => {
    const strong = evaluatePasswordPolicy(
      'Studio!Vault#2026',
      'maya@bernos.studio'
    );
    assert.equal(strong.isValid, true);
    assert.equal(strong.strengthLabel, 'STRONG');
    assert.equal(strong.passedCount, strong.totalCount);

    const mismatch = validatePasswordSetInputs({
      password: 'Studio!Vault#2026',
      confirmPassword: 'Studio!Vault#2027',
      email: 'maya@bernos.studio',
    });
    assert.equal(mismatch.isValid, false);
    assert.equal(mismatch.errors.confirmPassword, 'Passwords do not match.');

    const matched = validatePasswordSetInputs({
      password: 'Studio!Vault#2026',
      confirmPassword: 'Studio!Vault#2026',
      email: 'maya@bernos.studio',
    });
    assert.equal(matched.isValid, true);
    assert.deepEqual(matched.errors, {});
  });

  it('builds and parses invite links and messages cleanly', () => {
    const token = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const url = buildTeamInviteUrl('https://bernos.studio/', token);
    assert.equal(url, `https://bernos.studio/?invite=${token}`);
    assert.equal(extractInviteTokenFromSearch(`?invite=${token}`), token);
    assert.equal(extractInviteTokenFromSearch('?invite=short'), null);

    const msg = formatTeamInviteMessage({
      name: 'Maya Lin',
      email: 'maya@bernos.studio',
      role: 'ADMIN',
      inviteUrl: url,
    });
    assert.ok(msg.includes('Maya Lin'));
    assert.ok(msg.includes('ADMIN'));
    assert.ok(msg.includes(url));
  });
});
