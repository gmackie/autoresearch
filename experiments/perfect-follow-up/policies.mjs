// Both policies ask the same core, then choose from the same approved inventory.
import { BUDGET_MINUTES } from './evaluator.mjs';

// What a policy may see: never the scripted responses.
export function policyView(fixture) {
  return {
    anchors: fixture.anchors.map((anchor) => ({ ...anchor })),
    core: [...fixture.core],
    questions: fixture.questions.map(({ response, ...question }) => structuredClone(question)),
  };
}

const usable = (question, accessNeed) => !accessNeed || question.accessModes.includes(accessNeed);

export const fixed = ({ remaining }) => remaining[0];

// Critical gaps first, then uncovered anchors per minute, with a small continuity bonus.
export function guided({ view, remaining, covered, offered, previous }) {
  const critical = new Set(view.anchors.filter((a) => a.critical).map((a) => a.id));
  const value = (question) => {
    const gain = question.offers.reduce((sum, id) => {
      if (covered.has(id)) return sum;
      return sum + (offered.has(id) ? 0.5 : 1) + (critical.has(id) && !offered.has(id) ? 10 : 0);
    }, 0);
    const continuity = previous && question.topic === previous.topic ? 0.1 : 0;
    return gain / question.minutes + continuity;
  };
  return remaining.reduce((best, question) => (value(question) > value(best) ? question : best));
}

export function run(fixture, policy, { accessNeed = null } = {}) {
  const view = policyView(fixture);
  const scripted = new Map(fixture.questions.map((q) => [q.id, q.response]));
  const byId = new Map(view.questions.map((q) => [q.id, q]));
  const turns = [];
  const covered = new Set();
  const offered = new Set();
  let minutes = 0;
  let previous = null;

  const ask = (question) => {
    const evidence = usable(question, accessNeed) ? structuredClone(scripted.get(question.id)) : [];
    turns.push({ questionId: question.id, evidence });
    minutes += question.minutes;
    if (usable(question, accessNeed)) question.offers.forEach((id) => offered.add(id));
    evidence.filter((u) => u.verified && u.actor === 'candidate').forEach((u) => covered.add(u.anchor));
    previous = question;
  };

  view.core.forEach((id) => ask(byId.get(id)));
  for (;;) {
    const asked = new Set(turns.map((turn) => turn.questionId));
    const remaining = view.questions.filter(
      (q) => !asked.has(q.id) && usable(q, accessNeed) && minutes + q.minutes <= BUDGET_MINUTES,
    );
    if (!remaining.length) break;
    ask(policy({ view, remaining, covered, offered, previous }));
  }
  return { accessNeed, turns };
}
