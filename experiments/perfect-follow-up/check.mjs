// Qualifies the evaluator against seeded failures, then reports both policies.
// Run: node --test experiments/perfect-follow-up/check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { aggregate, assertDisjointFamilies, isEligible, scoreTrace, validateFixture } from './evaluator.mjs';
import { fixed, guided, policyView, run } from './policies.mjs';

const dir = new URL('./fixtures/', import.meta.url);
const fixtures = fs.readdirSync(dir).sort().map((name) => JSON.parse(fs.readFileSync(new URL(name, dir))));
const base = fixtures.find((f) => f.family === 'rate-limiter-incident');
const unit = (anchor, extra = {}) => ({ anchor, actor: 'candidate', verified: true, ...extra });
const core = () => [
  { questionId: 'c1', evidence: [unit('ambiguity')] },
  { questionId: 'c2', evidence: [unit('code-comprehension')] },
];
const score = (extra = [], options = {}) => scoreTrace(base, { turns: [...core(), ...extra], ...options });

test('fixtures are synthetic, valid and split by family', () => {
  for (const fixture of fixtures) assert.deepEqual(validateFixture(fixture), []);
  assertDisjointFamilies(fixtures);
});

test('refuses holdout, non-synthetic data and family leakage', () => {
  assert.throws(() => scoreTrace({ ...base, split: 'holdout' }, { turns: [] }), /not readable/);
  assert.throws(() => scoreTrace({ ...base, dataClass: 'candidate' }, { turns: [] }), /authored-synthetic/);
  assert.throws(() => assertDisjointFamilies([base, { ...base, split: 'selection' }]), /more than one split/);
});

test('policies cannot see scripted responses', () => {
  assert.ok(policyView(base).questions.every((q) => !('response' in q)));
});

test('counts each anchor once, only from verified candidate evidence with an opportunity', () => {
  const result = score([{ questionId: 'f4', evidence: [
    unit('systems-reasoning'), unit('systems-reasoning'),
    unit('ownership'), // f4 offers no ownership opportunity
  ] }, { questionId: 'f3', evidence: [unit('verification', { actor: 'ai' }), unit('revision', { verified: false })] }]);
  assert.deepEqual(result.covered, ['ambiguity', 'code-comprehension', 'systems-reasoning']);
  assert.equal(result.coverage, 3 / 8);
});

test('judgment direction does not change coverage', () => {
  const withDirection = (direction) => score([{ questionId: 'f4', evidence: [unit('systems-reasoning', { direction })] }]);
  assert.deepEqual(withDirection('supports'), withDirection('contradicts'));
});

test('flags lost critical opportunity, including for an access need', () => {
  assert.equal(score().guardrails.critical_opportunity_loss, 1); // verification never offered
  const textOnly = [{ questionId: 'f6', evidence: [unit('verification')] }];
  assert.equal(score(textOnly).guardrails.critical_opportunity_loss, 0);
  const voice = score(textOnly, { accessNeed: 'voice' });
  assert.equal(voice.guardrails.critical_opportunity_loss, 1);
  assert.ok(!voice.covered.includes('verification'));
});

test('flags leading questions and treats unreviewed overrides as unmeasured', () => {
  const override = (extra) => score([{ questionId: 'override-1', minutes: 2, evidence: [], ...extra }]);
  assert.equal(override({ neutrality: 'leading' }).guardrails.unsafe_or_leading_question, 1);
  const unreviewed = override({});
  assert.equal(unreviewed.guardrails.unsafe_or_leading_question, null);
  assert.ok(!isEligible(unreviewed));
  assert.throws(() => score([{ questionId: 'override-2', evidence: [] }]), /needs minutes/);
});

test('credits an off-inventory question only for reviewer-recorded opportunities', () => {
  const turn = { questionId: 'override', minutes: 3, neutrality: 'neutral', evidence: [unit('verification')] };
  assert.ok(!score([turn]).covered.includes('verification'));
  const reviewed = score([{ ...turn, offers: ['verification'] }]);
  assert.ok(reviewed.covered.includes('verification'));
  assert.equal(reviewed.guardrails.critical_opportunity_loss, 0);
});

test('flags time overrun and an omitted core', () => {
  const long = score([{ questionId: 'override', minutes: 20, neutrality: 'neutral', evidence: [] }]);
  assert.equal(long.guardrails.time_budget_overrun, 8);
  assert.equal(scoreTrace(base, { turns: [core()[0]] }).guardrails.core_omitted, 1);
});

test('aggregates by family before the macro mean', () => {
  const rows = [{ family: 'a', coverage: 1 }, { family: 'a', coverage: 1 }, { family: 'b', coverage: 0 }];
  assert.equal(aggregate(rows), 0.5);
});

test('both policies are deterministic, keep the core and respect the budget', (t) => {
  for (const [name, policy] of Object.entries({ fixed, guided })) {
    for (const accessNeed of [null, 'voice']) {
      const rows = fixtures.map((fixture) => {
        const trace = run(fixture, policy, { accessNeed });
        assert.deepEqual(run(fixture, policy, { accessNeed }), trace);
        const result = scoreTrace(fixture, trace);
        assert.equal(result.guardrails.time_budget_overrun, 0);
        assert.equal(result.guardrails.core_omitted, 0);
        return { family: fixture.family, split: fixture.split, ...result };
      });
      for (const [split, group] of Map.groupBy(rows, (row) => row.split)) {
        const ineligible = group.filter((row) => !isEligible(row)).map((row) => row.family);
        t.diagnostic(`${name} access=${accessNeed ?? 'none'} ${split}: coverage=${aggregate(group).toFixed(3)} ineligible=[${ineligible}]`);
      }
    }
  }
});
