# Workspace UI refinement

## One workspace, one experiment context

The sidebar has Dashboard, Experiments, and Reviews. Datasets & scorers and Connections form a separate Library group. Each experiment uses one shared selector with Monitor / Results / Candidates navigation. Switching views keeps the selected experiment. Candidate evidence belongs to its actual experiment rather than falling back to the first list entry. Route changes return to the top; existing hash URLs remain valid.

Dashboard emphasizes experiment state, active trials, simulated spend, pending reviews, and recent activity. Experiment rows open Monitor. Activity with a trial ID opens that candidate. A review item selects the corresponding review candidate. Decorative copy, duplicated run actions, and the hardcoded featured experiment chart have been removed.

## Setup without a forced wizard

Goals, Guardrails, Limits, and Agents are independent tabs. A valid form can be saved from any tab. Goal rows expose priority, name, and direction; metric keys, units, and targets expand on demand. Custom goals expand immediately, and reusable presets remain available through Add goals. Validation marks the affected tab and fields and reveals invalid hidden metric settings.

Primary, secondary, tertiary, quaternary, and additional priorities retain the existing contract semantics. Ordered priorities compare exact values in order. Later goals resolve exact ties; this interface does not silently introduce tolerance bands or weighted sums. Optional iteration caps, budget/time/plateau/target stops, custom guardrails, and agent settings remain supported. Editing a contract with evidence preserves the original version and forks the new search.

The mobile form keeps its footer outside the scrolling body, and the setup summary becomes expandable. Keyboard navigation works across the setup tabs.

## Monitor

One control area offers Start/Resume or Pause, Run one trial, and Stop when applicable. Limit exhaustion points to Review limits. Pause lets existing attempts settle; Stop cancels active assignments. A compact goal table, active phase rows, latest result, progress chart, recent activity, and agent state form the main view. Trial inspection, stop details, and runtime identifiers expand as needed. Inspect actions reveal and focus the inspector on narrow screens.

The connected state and Simulated results label distinguish live coordination from synthetic execution. Pending trials remain pending. Primary deltas use their actual sign, including Pareto compromises.

## Results and candidates

Results opens with the selected trial's outcome and reason. Summary holds ranked goal comparison and tradeoffs; Evidence holds paired case data, guardrails, and rerun variation; Trial history holds the complete ledger. All four leading priorities are visible. The decisive goal is highlighted, and exact numbers appear automatically when rounded decisive values would look tied. Recorded historical selection remains distinct from a reconstructed comparison.

CSV export, custom Pareto axes, minimize/maximize directions, development/selection/holdout splits, method caveats, and source references remain available. Main Results tabs support arrow keys, Home, and End.

Candidates emphasizes trial selection and evidence. Goals and search history are available in an expandable section. Run controls stay in Monitor.

## Verification boundary

The existing eleven-route server-render check and component JSX/CSS transforms passed before the workspace interruption. Closeout builds and browser observations are recorded separately in [CLOSEOUT.md](CLOSEOUT.md). Source review found a collapsed-sidebar accessibility issue; Library icon buttons now retain explicit names and tooltips.

This refinement does not turn simulated measurements into real evaluations. The [implementation plan](IMPLEMENTATION-PLAN.md) and [production checklist](PRODUCTION-CHECKLIST.md) define the remaining work.
