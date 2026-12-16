import { ScenarioNeed } from './certification-catalog.dto';
import {
  CERT_SCENARIO_STATUS,
  CERT_STEP_STATUS,
  CertScenarioStatus,
} from './certification-step-run.dto';

export type ReadinessStep = {
  stepId: number;
  isOptional: boolean;
  pathGroup: string | null;
  pathChoice: number | null;
};
export type ReadinessStepRun = { stepId: number; status: string };
export type ReadinessScenario = {
  scenarioId: number;
  name: string;
  displayName?: string | null;
  displayOrder: number;
  pathGroup: string | null;
  pathChoice: number | null;
  needs: ScenarioNeed[];
  isOptional: boolean;
};
export type ScenarioProgress = { status?: CertScenarioStatus; capturedVarNames: readonly string[] };
export type ProgressByScenarioId = Partial<Record<number, ScenarioProgress>>;
export type MissingNeed = { scenarioName: string; anyOfPathChoices: number[] };
export type TakenPathChoices = ReadonlyMap<string, ReadonlySet<number | null>>;

export const statusByScenarioIdOf = (
  progressByScenarioId: ProgressByScenarioId,
): Partial<Record<number, CertScenarioStatus>> =>
  Object.fromEntries(
    Object.entries(progressByScenarioId).flatMap(([scenarioId, progress]) =>
      progress?.status ? [[Number(scenarioId), progress.status]] : [],
    ),
  );

type GroupedScenario = Pick<ReadinessScenario, 'scenarioId'> & {
  pathGroup?: string | null;
  isOptional: boolean;
};

const PATH_TOKEN = /\[PATH\s*\d+\]/i;
const OPTIONAL_TOKEN = /\[optional\]/i;

export const isOptionalScenario = (steps: Pick<ReadinessStep, 'isOptional'>[]): boolean =>
  steps.length > 0 && steps.every((step) => step.isOptional);

type ScenarioOptionality = Pick<ReadinessScenario, 'isOptional'>;

const asRequired = (scenario: ScenarioOptionality, steps: ReadinessStep[]): ReadinessStep[] =>
  scenario.isOptional ? steps.map((step) => ({ ...step, isOptional: false })) : steps;

const trimStartSeparator = (text: string): string => {
  const trimmed = text.trimStart();
  return trimmed.startsWith('-') ? trimmed.slice(1).trimStart() : trimmed;
};

const trimEndSeparator = (text: string): string => {
  const trimmed = text.trimEnd();
  return trimmed.endsWith('-') ? trimmed.slice(0, -1).trimEnd() : trimmed;
};

const withoutToken = (name: string, token: RegExp, joiner: string): string => {
  const match = token.exec(name);
  if (!match) return name;
  const before = trimEndSeparator(name.slice(0, match.index));
  const after = trimStartSeparator(name.slice(match.index + match[0].length));
  return before && after ? `${before}${joiner}${after}` : before || after;
};

/** The display name without its "[PATH N]" token, which the page shows as a PATH badge. */
export const scenarioNameWithoutPath = (scenario: {
  displayName?: string | null;
  name: string;
  pathChoice: number | null;
}): string => {
  const name = scenario.displayName?.trim() || scenario.name;
  return scenario.pathChoice ? withoutToken(name, PATH_TOKEN, ' ') : name;
};

/** The step name without the "[optional]" and "[PATH N]" tokens its badges already show. */
export const stepNameWithoutTokens = (step: {
  name: string;
  isOptional: boolean;
  pathChoice: number | null;
}): string => {
  let name = step.name;
  if (step.isOptional) name = withoutToken(name, OPTIONAL_TOKEN, ' - ');
  if (step.pathChoice) name = withoutToken(name, PATH_TOKEN, ' - ');
  return name;
};

const groupBy = <T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> => {
  const groups = new Map<K, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
};

const stepIdsWithStatus = (runs: ReadinessStepRun[], status: string): Set<number> =>
  new Set(runs.filter((run) => run.status === status).map((run) => run.stepId));

const pathChoicesByGroup = (steps: ReadinessStep[]): Map<string, ReadinessStep[][]> => {
  const pathSteps = steps.filter((step) => step.pathGroup != null && !step.isOptional);
  return new Map(
    [...groupBy(pathSteps, (step) => step.pathGroup as string)].map(([group, groupSteps]) => [
      group,
      [...groupBy(groupSteps, (step) => step.pathChoice).values()],
    ]),
  );
};

const allIn = (steps: ReadinessStep[], stepIds: Set<number>): boolean =>
  steps.every((step) => stepIds.has(step.stepId));

const anyIn = (steps: ReadinessStep[], stepIds: Set<number>): boolean =>
  steps.some((step) => stepIds.has(step.stepId));

const choicesInPlay = (
  choices: ReadinessStep[][],
  takenScenarioChoices: ReadonlySet<number | null> | undefined,
): ReadinessStep[][] => {
  const locked = choices.filter((choice) => takenScenarioChoices?.has(choice[0].pathChoice));
  return locked.length > 0 ? locked : choices;
};

const takenChoices = (
  choices: ReadinessStep[][],
  passed: Set<number>,
  takenScenarioChoices: ReadonlySet<number | null> | undefined,
): ReadinessStep[][] => {
  const locked = choicesInPlay(choices, takenScenarioChoices);
  return locked !== choices ? locked : choices.filter((choice) => allIn(choice, passed));
};

export const deriveScenarioStatus = (
  scenario: ScenarioOptionality,
  steps: ReadinessStep[],
  runs: ReadinessStepRun[],
  takenScenarioChoices: TakenPathChoices = new Map(),
): CertScenarioStatus => {
  const requiredSteps = asRequired(scenario, steps);
  const passed = stepIdsWithStatus(runs, CERT_STEP_STATUS.success);
  const failed = stepIdsWithStatus(runs, CERT_STEP_STATUS.failed);
  const coreSteps = requiredSteps.filter((step) => !step.isOptional && step.pathGroup == null);
  const groups = [...pathChoicesByGroup(requiredSteps)].map(([group, choices]) =>
    choicesInPlay(choices, takenScenarioChoices.get(group)),
  );
  const groupDone = (choices: ReadinessStep[][]) => choices.some((choice) => allIn(choice, passed));

  if (
    anyIn(coreSteps, failed) ||
    groups.some((choices) => !groupDone(choices) && anyIn(choices.flat(), failed))
  )
    return CERT_SCENARIO_STATUS.failed;
  return allIn(coreSteps, passed) && groups.every(groupDone)
    ? CERT_SCENARIO_STATUS.completed
    : CERT_SCENARIO_STATUS.inprogress;
};

export const notRequiredStepIds = (
  scenario: ScenarioOptionality,
  steps: ReadinessStep[],
  runs: ReadinessStepRun[],
  takenScenarioChoices: TakenPathChoices = new Map(),
): Set<number> => {
  const passed = stepIdsWithStatus(runs, CERT_STEP_STATUS.success);
  const ids = new Set<number>();
  for (const [group, choices] of pathChoicesByGroup(asRequired(scenario, steps))) {
    const taken = takenChoices(choices, passed, takenScenarioChoices.get(group));
    if (taken.length === 0) continue;
    for (const choice of choices)
      if (!taken.includes(choice)) choice.forEach((step) => ids.add(step.stepId));
  }
  return ids;
};

const readinessUnits = (scenarios: GroupedScenario[]): GroupedScenario[][] => {
  const counted = scenarios.filter((scenario) => !scenario.isOptional);
  return [
    ...counted.filter((scenario) => scenario.pathGroup == null).map((scenario) => [scenario]),
    ...groupBy(
      counted.filter((scenario) => scenario.pathGroup != null),
      (scenario) => scenario.pathGroup,
    ).values(),
  ];
};

const isCompleted = (
  scenario: Pick<GroupedScenario, 'scenarioId'>,
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>>,
) => statusByScenarioId[scenario.scenarioId] === CERT_SCENARIO_STATUS.completed;

export const takenScenarioPathChoices = (
  scenarios: Pick<ReadinessScenario, 'scenarioId' | 'pathGroup' | 'pathChoice' | 'isOptional'>[],
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>>,
): TakenPathChoices => {
  const taken = new Map<string, Set<number | null>>();
  for (const scenario of scenarios) {
    if (
      scenario.isOptional ||
      scenario.pathGroup == null ||
      !isCompleted(scenario, statusByScenarioId)
    )
      continue;
    taken.set(
      scenario.pathGroup,
      (taken.get(scenario.pathGroup) ?? new Set()).add(scenario.pathChoice),
    );
  }
  return taken;
};

export const countReadyScenarios = (
  scenarios: GroupedScenario[],
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>>,
): { successful: number; total: number } => {
  const units = readinessUnits(scenarios);
  return {
    successful: units.filter((unit) =>
      unit.some((scenario) => isCompleted(scenario, statusByScenarioId)),
    ).length,
    total: units.length,
  };
};

export const notRequiredScenarioIds = (
  scenarios: GroupedScenario[],
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>>,
): Set<number> =>
  new Set(
    readinessUnits(scenarios)
      .filter(
        (unit) =>
          unit[0].pathGroup != null &&
          unit.some((scenario) => isCompleted(scenario, statusByScenarioId)),
      )
      .flatMap((unit) => unit.filter((scenario) => !isCompleted(scenario, statusByScenarioId)))
      .map((scenario) => scenario.scenarioId),
  );

const firstChoice = (choices: Iterable<number | null>): number | undefined =>
  [...choices].find((choice): choice is number => choice !== null);

export const pathTakenInstead = (
  scenario: Pick<ReadinessScenario, 'scenarioId' | 'pathGroup' | 'isOptional'>,
  step: ReadinessStep,
  scenarioSteps: ReadinessStep[],
  stepRuns: ReadinessStepRun[],
  catalogScenarios: Pick<
    ReadinessScenario,
    'scenarioId' | 'pathGroup' | 'pathChoice' | 'isOptional'
  >[],
  statusByScenarioId: Partial<Record<number, CertScenarioStatus>>,
): number | undefined => {
  const taken = takenScenarioPathChoices(catalogScenarios, statusByScenarioId);
  if (
    scenario.pathGroup != null &&
    notRequiredScenarioIds(catalogScenarios, statusByScenarioId).has(scenario.scenarioId)
  )
    return firstChoice(taken.get(scenario.pathGroup) ?? []);
  if (step.pathGroup == null) return undefined;
  const choices = pathChoicesByGroup(asRequired(scenario, scenarioSteps)).get(step.pathGroup) ?? [];
  const passed = stepIdsWithStatus(stepRuns, CERT_STEP_STATUS.success);
  const takenHere = takenChoices(choices, passed, taken.get(step.pathGroup)).map(
    (choice) => choice[0].pathChoice,
  );
  return takenHere.length > 0 && !takenHere.includes(step.pathChoice)
    ? firstChoice(takenHere)
    : undefined;
};

export const certStepPathTakenMessage = (takenChoice: number): string =>
  `Not required: you completed PATH ${takenChoice}.`;

const isOtherChoiceOfStepGroup = (
  target: Pick<ReadinessScenario, 'pathGroup' | 'pathChoice'>,
  step: Pick<ReadinessStep, 'pathGroup' | 'pathChoice'> | null,
): boolean =>
  target.pathGroup != null &&
  target.pathGroup === step?.pathGroup &&
  target.pathChoice !== step.pathChoice;

export type ResolvedNeed = { producer: ReadinessScenario; vars: string[] };

/** Each need's producing scenario, leaving out the other choice of the step's own path group. */
export const resolveStepNeeds = (
  scenario: ReadinessScenario,
  step: Pick<ReadinessStep, 'pathGroup' | 'pathChoice'> | null,
  catalogScenarios: ReadinessScenario[],
): ResolvedNeed[] =>
  scenario.needs.flatMap((need) => {
    const producer = catalogScenarios.find((candidate) => candidate.name === need.scenario);
    return producer && !isOtherChoiceOfStepGroup(producer, step)
      ? [{ producer, vars: need.vars }]
      : [];
  });

export const findMissingNeeds = (
  scenario: ReadinessScenario,
  step: Pick<ReadinessStep, 'pathGroup' | 'pathChoice'> | null,
  catalogScenarios: ReadinessScenario[],
  progressByScenarioId: ProgressByScenarioId,
): MissingNeed[] => {
  const isMet = (target: ReadinessScenario, vars: string[]) => {
    const progress = progressByScenarioId[target.scenarioId];
    return (
      progress?.status === CERT_SCENARIO_STATUS.completed ||
      vars.every((name) => progress?.capturedVarNames.includes(name))
    );
  };
  const resolved = resolveStepNeeds(scenario, step, catalogScenarios).map(({ producer, vars }) => ({
    target: producer,
    met: isMet(producer, vars),
  }));
  const byTarget = [...groupBy(resolved, ({ target }) => target.scenarioId).values()].map(
    (needs) => ({ target: needs[0].target, met: needs.every(({ met }) => met) }),
  );
  const units = groupBy(byTarget, ({ target }) => target.pathGroup ?? target.scenarioId);
  return [...units.values()]
    .filter((alternatives) => !alternatives.some(({ met }) => met))
    .map((alternatives) =>
      alternatives.map(({ target }) => target).sort((a, b) => a.displayOrder - b.displayOrder),
    )
    .sort((a, b) => a[0].displayOrder - b[0].displayOrder)
    .map((targets) => ({
      scenarioName: scenarioNameWithoutPath(targets[0]),
      anyOfPathChoices: targets.flatMap((target) => target.pathChoice ?? []),
    }));
};

export const missingNeedLabel = ({ scenarioName, anyOfPathChoices }: MissingNeed): string =>
  anyOfPathChoices.length === 0
    ? scenarioName
    : `${scenarioName} (${anyOfPathChoices.map((choice) => `PATH ${choice}`).join(' or ')})`;

export const CERT_STEP_NEEDS_LIST_LEAD = 'Run these scenarios first:';

export const certStepNeedsMessage = (missing: MissingNeed[]): string => {
  const labels = missing.map((need) => `'${missingNeedLabel(need)}'`);
  if (labels.length === 0) return '';
  return labels.length === 1
    ? `Run ${labels[0]} first.`
    : `${CERT_STEP_NEEDS_LIST_LEAD} ${labels.join(', ')}.`;
};
