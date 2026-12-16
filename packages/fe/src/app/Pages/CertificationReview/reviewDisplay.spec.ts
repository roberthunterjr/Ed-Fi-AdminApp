import 'reflect-metadata';
import { CertificationReviewScenarioDto, CertificationReviewStepDto } from '@edanalytics/models';
import {
  SCENARIO_STATUS_DISPLAY,
  STEP_STATUS_DISPLAY,
} from '../CertificationV2/certificationStepResults';
import {
  countPassedSteps,
  REVIEW_SCENARIO_STATUS_DISPLAY,
  REVIEW_STEP_STATUS_DISPLAY,
  reviewDomainNames,
  reviewNotRequiredScenarioIds,
  reviewNotRequiredStepIds,
} from './reviewDisplay';

const step = (
  stepId: number,
  status: 'success' | 'failed' | null,
  flags: Partial<Pick<CertificationReviewStepDto, 'isOptional' | 'pathGroup' | 'pathChoice'>> = {},
): CertificationReviewStepDto =>
  ({
    stepId,
    name: `Step ${stepId}`,
    isOptional: false,
    pathGroup: null,
    pathChoice: null,
    ...flags,
    result: status
      ? {
          stepId,
          status,
          ranAt: '2026-11-11T09:00:00.000Z',
          inputs: {},
          responseStatus: 200,
          errors: [],
        }
      : null,
  }) as CertificationReviewStepDto;

const scenario = (
  scenarioId: number,
  domainName: string,
  fields: Partial<CertificationReviewScenarioDto> = {},
) =>
  ({
    scenarioId,
    domainName,
    name: `Scenario ${scenarioId}`,
    pathGroup: null,
    pathChoice: null,
    status: null,
    isOptional: false,
    steps: [],
    ...fields,
  }) as CertificationReviewScenarioDto;

const onPath = (pathChoice: number) => ({ pathGroup: 'staff-delivery', pathChoice });
const pathOne = (status: CertificationReviewScenarioDto['status']) =>
  scenario(5, 'Intervention', { ...onPath(1), status });
const pathTwo = (status: CertificationReviewScenarioDto['status']) =>
  scenario(6, 'Intervention', { ...onPath(2), status });
const recovery = scenario(7, 'Intervention', {
  steps: [
    step(1, 'success'),
    step(2, null, { isOptional: true }),
    step(3, 'success', onPath(1)),
    step(4, null, onPath(2)),
  ],
});

describe('review status labels', () => {
  it('says Passed for a passed scenario and step', () => {
    expect(REVIEW_SCENARIO_STATUS_DISPLAY.success.label).toBe('Passed');
    expect(REVIEW_STEP_STATUS_DISPLAY.success.label).toBe('Passed');
  });

  it('keeps the vendor colours and the other labels', () => {
    expect(REVIEW_SCENARIO_STATUS_DISPLAY.success.dotColor).toBe(
      SCENARIO_STATUS_DISPLAY.success.dotColor,
    );
    expect(REVIEW_STEP_STATUS_DISPLAY.failed).toEqual(STEP_STATUS_DISPLAY.failed);
    expect(REVIEW_STEP_STATUS_DISPLAY.notExecuted.label).toBe('Not executed');
    expect(REVIEW_SCENARIO_STATUS_DISPLAY.inProgress).toEqual(SCENARIO_STATUS_DISPLAY.inProgress);
  });

  it('leaves the vendor label as Successful', () => {
    expect(STEP_STATUS_DISPLAY.success.label).toBe('Successful');
    expect(SCENARIO_STATUS_DISPLAY.success.label).toBe('Successful');
  });
});

describe('countPassedSteps', () => {
  it('counts the passed steps out of the steps shown', () => {
    const steps = [step(1, 'success'), step(2, 'failed'), step(3, null), step(4, 'success')];
    expect(countPassedSteps(scenario(1, 'Staff', { steps }), [])).toEqual({
      passed: 2,
      total: 4,
    });
  });

  it('is 0 of 0 for a scenario without steps', () => {
    expect(countPassedSteps(scenario(1, 'Staff'), [])).toEqual({ passed: 0, total: 0 });
  });

  it("leaves out optional steps and the untaken path's steps", () => {
    expect(countPassedSteps(recovery, [recovery])).toEqual({ passed: 2, total: 2 });
  });

  it('follows the path scenario the vendor completed', () => {
    expect(countPassedSteps(recovery, [pathTwo('completed'), recovery])).toEqual({
      passed: 1,
      total: 2,
    });
  });

  it('counts every step of an all-optional scenario, less the untaken path steps', () => {
    const allOptionalSteps = Array.from({ length: 15 }, (_, index) => {
      const stepId = index + 1;
      const choice = stepId === 14 ? 1 : stepId === 9 || stepId === 15 ? 2 : null;
      return step(stepId, null, {
        isOptional: true,
        ...(choice === null ? {} : onPath(choice)),
      });
    });
    const allOptional = scenario(9, 'Staff', { isOptional: true, steps: allOptionalSteps });
    expect(countPassedSteps(allOptional, [pathOne('completed'), allOptional])).toEqual({
      passed: 0,
      total: 13,
    });
  });
});

describe('reviewNotRequiredScenarioIds', () => {
  it('marks the other path scenario once one completed', () => {
    expect(reviewNotRequiredScenarioIds([pathOne('completed'), pathTwo('failed')])).toEqual(
      new Set([6]),
    );
  });

  it('marks nothing before a path scenario completed', () => {
    expect(reviewNotRequiredScenarioIds([pathOne('inprogress'), pathTwo(null)])).toEqual(new Set());
  });
});

describe('reviewNotRequiredStepIds', () => {
  it("marks the other path's steps once one path's steps passed", () => {
    expect(reviewNotRequiredStepIds(recovery, [recovery])).toEqual(new Set([4]));
  });

  it('marks nothing in a scenario without paths', () => {
    const plain = scenario(1, 'Staff', { steps: [step(1, null)] });
    expect(reviewNotRequiredStepIds(plain, [plain])).toEqual(new Set());
  });

  it("follows the scenario's stored isOptional flag when a disabled required step is listed too", () => {
    const optionalOnPath = (stepId: number, pathChoice: number) =>
      step(stepId, null, { isOptional: true, ...onPath(pathChoice) });
    const steps = [step(1, null), optionalOnPath(2, 1), optionalOnPath(3, 2)];
    const optionalScenario = scenario(9, 'Intervention', { isOptional: true, steps });
    const scenarios = [pathOne('completed'), optionalScenario];
    expect(reviewNotRequiredStepIds(optionalScenario, scenarios)).toEqual(new Set([3]));
  });
});

describe('reviewDomainNames', () => {
  it('lists each domain once, in the order the scenarios come', () => {
    expect(
      reviewDomainNames([
        scenario(1, 'Enrollment'),
        scenario(2, 'Staff'),
        scenario(3, 'Enrollment'),
        scenario(4, 'Assessment'),
      ]),
    ).toEqual(['Enrollment', 'Staff', 'Assessment']);
  });
});
