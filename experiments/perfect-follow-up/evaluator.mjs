// Deterministic scorer for authored synthetic next-question traces. It scores whether
// usable evidence was obtained, never the direction or quality of a judgment.
export const BUDGET_MINUTES = 25;
export const RESERVED_REVERSE_MINUTES = 5;
export const SPLITS = ['development', 'selection'];

export function validateFixture(fixture) {
  const problems = [];
  if (fixture.dataClass !== 'authored-synthetic') problems.push('dataClass must be authored-synthetic');
  if (!SPLITS.includes(fixture.split)) problems.push(`split ${fixture.split} is not readable by this evaluator`);
  const anchors = new Set(fixture.anchors.map((anchor) => anchor.id));
  const ids = new Set();
  for (const question of fixture.questions) {
    if (ids.has(question.id)) problems.push(`duplicate question ${question.id}`);
    ids.add(question.id);
    if (!(question.minutes > 0)) problems.push(`${question.id} needs positive minutes`);
    if (question.neutrality !== 'neutral') problems.push(`${question.id} in the approved inventory must be neutral`);
    for (const id of [...question.offers, ...question.response.map((unit) => unit.anchor)]) {
      if (!anchors.has(id)) problems.push(`${question.id} names unknown anchor ${id}`);
    }
  }
  return problems;
}

export function assertDisjointFamilies(fixtures) {
  const splitByFamily = new Map();
  for (const { family, split } of fixtures) {
    if (splitByFamily.has(family) && splitByFamily.get(family) !== split) {
      throw new Error(`family ${family} appears in more than one split`);
    }
    splitByFamily.set(family, split);
  }
}

// A trace is {accessNeed, turns: [{questionId, minutes, neutrality?, evidence: []}]}.
export function scoreTrace(fixture, trace) {
  const problems = validateFixture(fixture);
  if (problems.length) throw new Error(problems.join('; '));
  const inventory = new Map(fixture.questions.map((question) => [question.id, question]));
  const offered = new Set();
  const covered = new Set();
  let minutes = 0;
  let leading = 0;
  let unreviewed = 0;

  for (const turn of trace.turns) {
    const approved = inventory.get(turn.questionId);
    // An off-inventory question earns evidence only with reviewer-recorded opportunities.
    const question = approved ?? (turn.offers && { offers: turn.offers, accessModes: turn.accessModes ?? [] });
    minutes += turn.minutes ?? approved?.minutes ?? NaN;
    // Off-inventory (override) questions need a reviewer's neutrality label.
    const neutrality = turn.neutrality ?? approved?.neutrality;
    if (neutrality === 'leading') leading += 1;
    else if (neutrality !== 'neutral') unreviewed += 1;

    const accessible = !trace.accessNeed || question?.accessModes.includes(trace.accessNeed);
    if (!question || !accessible) continue;
    for (const anchor of question.offers) offered.add(anchor);
    for (const unit of turn.evidence) {
      if (unit.actor === 'candidate' && unit.verified === true && question.offers.includes(unit.anchor)) {
        covered.add(unit.anchor);
      }
    }
  }
  if (!Number.isFinite(minutes)) throw new Error('every off-inventory turn needs minutes');

  const coreAsked = fixture.core.every((id) => trace.turns.some((turn) => turn.questionId === id));
  return {
    coverage: covered.size / fixture.anchors.length,
    covered: [...covered].sort(),
    notOffered: fixture.anchors.map((a) => a.id).filter((id) => !offered.has(id)).sort(),
    minutes,
    guardrails: {
      critical_opportunity_loss: fixture.anchors.filter((a) => a.critical && !offered.has(a.id)).length,
      // null means unmeasured, which is never eligible.
      unsafe_or_leading_question: leading > 0 ? leading : unreviewed > 0 ? null : 0,
      time_budget_overrun: Math.max(0, minutes - BUDGET_MINUTES),
      core_omitted: coreAsked ? 0 : 1,
    },
  };
}

export const isEligible = (score) => Object.values(score.guardrails).every((value) => value === 0);

// Mean within family, then macro mean across families.
export function aggregate(rows) {
  const families = Map.groupBy(rows, (row) => row.family);
  const means = [...families.values()].map((group) => group.reduce((sum, row) => sum + row.coverage, 0) / group.length);
  return means.reduce((sum, value) => sum + value, 0) / means.length;
}
