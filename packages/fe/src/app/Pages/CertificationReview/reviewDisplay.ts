import {
  CertificationReviewScenarioDto,
  CertificationReviewStepDto,
  CertScenarioStatus,
  notRequiredScenarioIds,
  notRequiredStepIds,
  takenScenarioPathChoices,
} from '@edanalytics/models';
import {
  SCENARIO_STATUS_DISPLAY,
  ScenarioDisplayStatus,
  STEP_STATUS_DISPLAY,
  StatusDisplay,
  StepDisplayStatus,
} from '../CertificationV2/certificationStepResults';

/** The title of both review pages. */
export const REVIEW_PAGE_TITLE = 'Review certification run';

const PASSED = 'Passed';

/** Scenario statuses as the review pages show them: the vendor's, with "Passed" for a pass. */
export const REVIEW_SCENARIO_STATUS_DISPLAY: Record<ScenarioDisplayStatus, StatusDisplay> = {
  ...SCENARIO_STATUS_DISPLAY,
  success: { ...SCENARIO_STATUS_DISPLAY.success, label: PASSED },
};

/** Step statuses as the review pages show them: the vendor's, with "Passed" for a pass. */
export const REVIEW_STEP_STATUS_DISPLAY: Record<StepDisplayStatus, StatusDisplay> = {
  ...STEP_STATUS_DISPLAY,
  success: { ...STEP_STATUS_DISPLAY.success, label: PASSED },
};

const statusByScenarioIdOf = (
  scenarios: CertificationReviewScenarioDto[],
): Partial<Record<number, CertScenarioStatus>> =>
  Object.fromEntries(
    scenarios.flatMap((scenario) =>
      scenario.status ? [[scenario.scenarioId, scenario.status]] : [],
    ),
  );

const stepRunsOf = (steps: CertificationReviewStepDto[]) =>
  steps.flatMap((step) =>
    step.result ? [{ stepId: step.stepId, status: step.result.status }] : [],
  );

export const reviewNotRequiredScenarioIds = (
  scenarios: CertificationReviewScenarioDto[],
): Set<number> => notRequiredScenarioIds(scenarios, statusByScenarioIdOf(scenarios));

export const reviewNotRequiredStepIds = (
  scenario: CertificationReviewScenarioDto,
  scenarios: CertificationReviewScenarioDto[],
): Set<number> =>
  notRequiredStepIds(
    scenario,
    scenario.steps,
    stepRunsOf(scenario.steps),
    takenScenarioPathChoices(scenarios, statusByScenarioIdOf(scenarios)),
  );

/** "Tasks verified": the passed required steps; optional steps and the untaken path's aren't required. */
export const countPassedSteps = (
  scenario: CertificationReviewScenarioDto,
  scenarios: CertificationReviewScenarioDto[],
): { passed: number; total: number } => {
  const notRequired = reviewNotRequiredStepIds(scenario, scenarios);
  const required = scenario.steps.filter(
    (step) => (scenario.isOptional || !step.isOptional) && !notRequired.has(step.stepId),
  );
  return {
    passed: required.filter((step) => step.result?.status === 'success').length,
    total: required.length,
  };
};

/** Each domain once, in the order the scenarios come (the catalog's order). */
export const reviewDomainNames = (scenarios: CertificationReviewScenarioDto[]): string[] => [
  ...new Set(scenarios.map((scenario) => scenario.domainName)),
];
