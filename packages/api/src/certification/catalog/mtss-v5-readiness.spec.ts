import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import {
  countReadyScenarios,
  CertScenarioStatus,
  deriveScenarioStatus,
  findMissingNeeds,
  isOptionalScenario,
  pathTakenInstead,
  ReadinessScenario,
  ReadinessStep,
  ScenarioProgress,
  takenScenarioPathChoices,
} from '@edanalytics/models';
import { readScenarioConfig } from './scenario-config';

const fixturesRoot = path.join(__dirname, '__fixtures__', 'mtss-v5-configs');
const names = fs.readdirSync(fixturesRoot).sort();
const configs = names.map((name) => ({
  name,
  config: readScenarioConfig(path.join(fixturesRoot, name)),
}));

// Only these fixtures list every step; the rest list special steps only.
const FULLY_LISTED = ['Recovery and Resubmission Scenarios'];

const stepsOf = (scenarioId: number): ReadinessStep[] => {
  const { name, config } = configs[scenarioId - 1];
  const listed = Object.values(config.steps).map((step, index) => ({
    stepId: scenarioId * 100 + index + 1,
    isOptional: step.optional,
    pathGroup: step.path?.group ?? null,
    pathChoice: step.path?.choice ?? null,
  }));
  if (FULLY_LISTED.includes(name)) return listed;
  return [
    { stepId: scenarioId * 100, isOptional: false, pathGroup: null, pathChoice: null },
    ...listed,
  ];
};

const scenarios: ReadinessScenario[] = configs.map(({ name, config }, index) => ({
  scenarioId: index + 1,
  name,
  displayOrder: index + 1,
  pathGroup: config.path?.group ?? null,
  pathChoice: config.path?.choice ?? null,
  needs: config.needs,
  isOptional: isOptionalScenario(stepsOf(index + 1)),
}));

const recovery = scenarios.find(
  (scenario) => scenario.name === 'Recovery and Resubmission Scenarios',
) as ReadinessScenario;

/** A vendor who takes one path, skips optional steps and runs a step only when it isn't blocked. */
const finishAlong = (choice: number) => {
  const status: Partial<Record<number, CertScenarioStatus>> = {};
  const progress: Partial<Record<number, ScenarioProgress>> = {};
  let ranSomething = true;
  while (ranSomething) {
    ranSomething = false;
    for (const scenario of scenarios) {
      if (status[scenario.scenarioId] === 'completed') continue;
      if (scenario.pathChoice !== null && scenario.pathChoice !== choice) continue;
      const steps = stepsOf(scenario.scenarioId);
      const toRun = steps.filter(
        (step) =>
          !step.isOptional &&
          (step.pathChoice === null || step.pathChoice === choice) &&
          pathTakenInstead(scenario, step, steps, [], scenarios, status) === undefined,
      );
      if (toRun.length === 0) continue;
      if (toRun.some((step) => findMissingNeeds(scenario, step, scenarios, progress).length > 0))
        continue;
      const runs = toRun.map((step) => ({ stepId: step.stepId, status: 'success' }));
      const taken = takenScenarioPathChoices(scenarios, status);
      status[scenario.scenarioId] = deriveScenarioStatus(scenario, steps, runs, taken);
      // The configs don't say which step captures what, so only completion meets a need here.
      progress[scenario.scenarioId] = { status: status[scenario.scenarioId], capturedVarNames: [] };
      ranSomething = true;
    }
  }
  return status;
};

describe('the real MTSS v5 scenario configs', () => {
  it('name only scenarios that exist in their needs', () => {
    const needed = scenarios.flatMap((scenario) => scenario.needs.map((need) => need.scenario));
    expect(needed.length).toBeGreaterThan(0);
    for (const name of needed) expect(names).toContain(name);
  });

  it('have 5 required items: a path group counts once and Recovery is optional', () => {
    expect(countReadyScenarios(scenarios, {})).toEqual({ successful: 0, total: 5 });
  });

  it.each([1, 2])('let a vendor finish the run along PATH %i without getting stuck', (choice) => {
    const status = finishAlong(choice);

    expect(countReadyScenarios(scenarios, status)).toEqual({ successful: 5, total: 5 });
    const otherPath = scenarios.find(
      (scenario) => scenario.pathGroup !== null && scenario.pathChoice !== choice,
    ) as ReadinessScenario;
    expect(status[otherPath.scenarioId]).toBeUndefined();
    expect(status[recovery.scenarioId]).toBeUndefined();
  });

  it('completes Recovery along PATH 1 when every step except its PATH 2 steps passed', () => {
    const status = finishAlong(1);
    const runs = stepsOf(recovery.scenarioId)
      .filter((step) => step.pathChoice !== 2)
      .map((step) => ({ stepId: step.stepId, status: 'success' }));

    expect(
      deriveScenarioStatus(
        recovery,
        stepsOf(recovery.scenarioId),
        runs,
        takenScenarioPathChoices(scenarios, status),
      ),
    ).toBe('completed');
  });
});
