import {
  CERT_SCENARIO_STATUS,
  CertScenarioStatus,
  ReadinessScenario,
  ReadinessStep,
  ResolvedNeed,
  resolveStepNeeds,
  takenScenarioPathChoices,
} from '@edanalytics/models';
import { CapturedVars } from './captured-vars';

const hasVar = (vars: CapturedVars, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(vars, name);

export const pickNeededVars = (
  scenario: ReadinessScenario,
  step: Pick<ReadinessStep, 'pathGroup' | 'pathChoice'> | null,
  catalogScenarios: ReadinessScenario[],
  capturedVarsByScenarioId: Partial<Record<number, CapturedVars | null>>,
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>> = {},
): CapturedVars => {
  const isCompleted = (producer: ReadinessScenario) =>
    statusByScenarioId[producer.scenarioId] === CERT_SCENARIO_STATUS.completed;
  const taken = takenScenarioPathChoices(catalogScenarios, statusByScenarioId);
  const isUntaken = ({ pathGroup, pathChoice }: ReadinessScenario) => {
    const takenChoices = pathGroup == null ? undefined : taken.get(pathGroup);
    return takenChoices !== undefined && !takenChoices.has(pathChoice);
  };
  const unitOrder = ({ pathGroup, displayOrder }: ReadinessScenario) =>
    pathGroup == null
      ? displayOrder
      : Math.min(
          ...catalogScenarios
            .filter((candidate) => candidate.pathGroup === pathGroup)
            .map((candidate) => candidate.displayOrder),
        );
  type Order = (a: ReadinessScenario, b: ReadinessScenario) => number;
  const untakenPathLast: Order = (a, b) => Number(isUntaken(a)) - Number(isUntaken(b));
  // A later scenario re-captures what an earlier one published, so its values are the latest.
  const latestFirst: Order = (a, b) => unitOrder(b) - unitOrder(a);
  const completedFirst: Order = (a, b) => Number(isCompleted(b)) - Number(isCompleted(a));
  const catalogOrder: Order = (a, b) => a.displayOrder - b.displayOrder;
  const byPrecedence = ({ producer: a }: ResolvedNeed, { producer: b }: ResolvedNeed) =>
    untakenPathLast(a, b) || latestFirst(a, b) || completedFirst(a, b) || catalogOrder(a, b);

  const sources = resolveStepNeeds(scenario, step, catalogScenarios).sort(byPrecedence);

  const picked: CapturedVars = {};
  for (const { producer, vars } of sources) {
    const captured = capturedVarsByScenarioId[producer.scenarioId];
    if (!captured) continue;
    for (const name of vars) {
      if (hasVar(captured, name) && !hasVar(picked, name)) picked[name] = captured[name];
    }
  }
  return picked;
};

/** What a step starts with: the needed values, then the scenario's own values on top. */
export const restoredStepVars = (injected: CapturedVars, own: CapturedVars): CapturedVars => ({
  ...injected,
  ...own,
});

export const withoutUnchangedInjected = (
  captured: CapturedVars,
  injected: CapturedVars,
  ownProvides: readonly string[],
): CapturedVars =>
  Object.fromEntries(
    Object.entries(captured).filter(
      ([name, value]) =>
        !hasVar(injected, name) || ownProvides.includes(name) || injected[name] !== value,
    ),
  );
