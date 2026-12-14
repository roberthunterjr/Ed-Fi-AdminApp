import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import {
  countReadyScenarios,
  CertScenarioStatus,
  deriveScenarioStatus,
  findMissingNeeds,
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

const scenarios: ReadinessScenario[] = configs.map(({ name, config }, index) => ({
  scenarioId: index + 1,
  name,
  displayOrder: index + 1,
  pathGroup: config.path?.group ?? null,
  pathChoice: config.path?.choice ?? null,
  needs: config.needs,
}));

// The configs list only the special steps; one plain step stands for the rest.
const stepsOf = (scenarioId: number): ReadinessStep[] => [
  { stepId: scenarioId * 100, isOptional: false, pathGroup: null, pathChoice: null },
  ...Object.values(configs[scenarioId - 1].config.steps).map((step, index) => ({
    stepId: scenarioId * 100 + index + 1,
    isOptional: step.optional,
    pathGroup: step.path?.group ?? null,
    pathChoice: step.path?.choice ?? null,
  })),
];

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
      if (toRun.some((step) => findMissingNeeds(scenario, step, scenarios, progress).length > 0))
        continue;
      const runs = toRun.map((step) => ({ stepId: step.stepId, status: 'success' }));
      const taken = takenScenarioPathChoices(scenarios, status);
      status[scenario.scenarioId] = deriveScenarioStatus(steps, runs, taken);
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

  it('have 6 required items: a path group counts once', () => {
    expect(countReadyScenarios(scenarios, {})).toEqual({ successful: 0, total: 6 });
  });

  it.each([1, 2])('let a vendor finish the run along PATH %i without getting stuck', (choice) => {
    const status = finishAlong(choice);

    expect(countReadyScenarios(scenarios, status)).toEqual({ successful: 6, total: 6 });
    const otherPath = scenarios.find(
      (scenario) => scenario.pathGroup !== null && scenario.pathChoice !== choice,
    ) as ReadinessScenario;
    expect(status[otherPath.scenarioId]).toBeUndefined();
  });
});
