import 'reflect-metadata';
import {
  ReadinessScenario,
  ReadinessStep,
  ScenarioProgress,
  certStepNeedsMessage,
  certStepPathTakenMessage,
  countReadyScenarios,
  deriveScenarioStatus,
  findMissingNeeds,
  isOptionalScenario,
  notRequiredScenarioIds,
  notRequiredStepIds,
  pathTakenInstead,
  resolveStepNeeds,
  scenarioNameWithoutPath,
  stepNameWithoutTokens,
  missingNeedLabel,
  CERT_STEP_NEEDS_LIST_LEAD,
  statusByScenarioIdOf,
  takenScenarioPathChoices,
} from './certification-readiness';
import { CertScenarioStatus } from './certification-step-run.dto';

const core = (stepId: number): ReadinessStep => ({
  stepId,
  isOptional: false,
  pathGroup: null,
  pathChoice: null,
});
const optional = (stepId: number): ReadinessStep => ({ ...core(stepId), isOptional: true });
const onPath = (stepId: number, pathChoice: number): ReadinessStep => ({
  ...core(stepId),
  pathGroup: 'staff-delivery',
  pathChoice,
});
const REQUIRED_SCENARIO = { isOptional: false };
const OPTIONAL_SCENARIO = { isOptional: true };
const success = (stepId: number) => ({ stepId, status: 'success' });
const failed = (stepId: number) => ({ stepId, status: 'failed' });

const RECOVERY_STEPS: ReadinessStep[] = [
  core(1),
  optional(6),
  onPath(8, 2),
  core(10),
  onPath(13, 1),
  onPath(14, 2),
];

describe('deriveScenarioStatus', () => {
  it('keeps the SIS rule for all-core steps', () => {
    expect(deriveScenarioStatus(REQUIRED_SCENARIO, [core(1), core(2)], [success(1)])).toBe(
      'inprogress',
    );
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, [core(1), core(2)], [success(1), failed(2)]),
    ).toBe('failed');
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, [core(1), core(2)], [success(1), success(2)]),
    ).toBe('completed');
  });

  it('ignores the runs of steps it was not given, such as disabled ones', () => {
    expect(deriveScenarioStatus(REQUIRED_SCENARIO, [core(1)], [success(1), failed(2)])).toBe(
      'completed',
    );
  });

  it('ignores a failed optional step', () => {
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, [core(1), optional(2)], [success(1), failed(2)]),
    ).toBe('completed');
  });

  it('completes when one path choice fully passed despite a failed step on the other', () => {
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, RECOVERY_STEPS, [
        success(1),
        success(10),
        success(8),
        success(14),
        failed(13),
      ]),
    ).toBe('completed');
  });

  it('fails when no path choice is complete and a path step failed', () => {
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, RECOVERY_STEPS, [
        success(1),
        success(10),
        success(8),
        failed(13),
      ]),
    ).toBe('failed');
  });

  it('is in progress when core passed but no path step ran', () => {
    expect(deriveScenarioStatus(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(1), success(10)])).toBe(
      'inprogress',
    );
  });

  it('fails on a failed core step even when a path choice is complete', () => {
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, RECOVERY_STEPS, [
        failed(1),
        success(10),
        success(8),
        success(14),
      ]),
    ).toBe('failed');
  });

  it('requires the completed path scenario choice, even when the other choice passed here', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    const otherChoicePassed = [success(1), success(10), success(8), success(14)];
    expect(deriveScenarioStatus(REQUIRED_SCENARIO, RECOVERY_STEPS, otherChoicePassed, taken)).toBe(
      'inprogress',
    );
    expect(
      deriveScenarioStatus(
        REQUIRED_SCENARIO,
        RECOVERY_STEPS,
        [...otherChoicePassed, success(13)],
        taken,
      ),
    ).toBe('completed');
  });

  it('ignores a failed step of the choice the path scenarios did not take', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(
      deriveScenarioStatus(
        REQUIRED_SCENARIO,
        RECOVERY_STEPS,
        [success(1), success(10), failed(8)],
        taken,
      ),
    ).toBe('inprogress');
  });

  it('passes a path choice whose only failed step is optional', () => {
    const steps = [core(1), onPath(8, 2), { ...onPath(9, 2), isOptional: true }, onPath(13, 1)];
    expect(
      deriveScenarioStatus(REQUIRED_SCENARIO, steps, [success(1), success(8), failed(9)]),
    ).toBe('completed');
  });
});

describe('notRequiredStepIds', () => {
  it('returns the other choice steps once PATH 2 fully passed', () => {
    expect(
      notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(8), success(14)]),
    ).toEqual(new Set([13]));
  });

  it('is empty when no choice fully passed', () => {
    expect(notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(8), failed(13)])).toEqual(
      new Set(),
    );
  });

  it('is empty when both choices fully passed', () => {
    expect(
      notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(8), success(13), success(14)]),
    ).toEqual(new Set());
  });

  it('returns the steps of the other choice once that scenario-level choice was taken', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(1)], taken)).toEqual(
      new Set([8, 14]),
    );
  });

  it('follows the completed path scenario over a choice passed in this scenario', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(
      notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [success(8), success(14)], taken),
    ).toEqual(new Set([8, 14]));
  });

  it('is empty when both scenario-level choices were taken', () => {
    const taken = new Map([['staff-delivery', new Set([1, 2])]]);
    expect(notRequiredStepIds(REQUIRED_SCENARIO, RECOVERY_STEPS, [], taken)).toEqual(new Set());
  });
});

const PUBLISH = 'Publish and Maintain Intervention Definitions';
const ASSIGN = 'Assign a Student to an Intervention';
const RECORD = 'Record Intervention Participation Events';
const DOSAGE = 'Assigned Versus Delivered Dosage';
const PATH_1 = 'Associate Staff with Intervention Delivery - [PATH 1]';
const PATH_2 = 'Associate Staff with Intervention Delivery - [PATH 2]';
const RECOVERY = 'Recovery and Resubmission Scenarios';

const scenario = (
  scenarioId: number,
  name: string,
  needs: ReadinessScenario['needs'] = [],
  pathChoice: number | null = null,
): ReadinessScenario => ({
  scenarioId,
  name,
  displayOrder: scenarioId,
  pathGroup: pathChoice === null ? null : 'staff-delivery',
  pathChoice,
  needs,
  isOptional: false,
});

const MTSS: ReadinessScenario[] = [
  scenario(1, PUBLISH),
  scenario(2, ASSIGN, [
    {
      scenario: PUBLISH,
      vars: ['firstInterventionEducationOrganizationId', 'firstInterventionIdentificationCode'],
    },
  ]),
  scenario(3, RECORD, [
    { scenario: ASSIGN, vars: ['firstStudentInterventionAssociationStudentUniqueId'] },
  ]),
  scenario(4, DOSAGE, [{ scenario: RECORD, vars: ['sessionNotHeldCategory'] }]),
  scenario(5, PATH_1, [{ scenario: PUBLISH, vars: ['firstInterventionUniqueId'] }], 1),
  scenario(
    6,
    PATH_2,
    [{ scenario: ASSIGN, vars: ['firstStudentInterventionAssociationCohortKey'] }],
    2,
  ),
  scenario(7, RECOVERY, [
    {
      scenario: RECORD,
      vars: ['sixthStudentInterventionAttendanceEventUniqueId', 'sessionNotHeldCategory'],
    },
    { scenario: PATH_1, vars: ['firstInterventionStaffUniqueIds'] },
    { scenario: PATH_2, vars: ['firstCohortIdentifier', 'firstStaffCohortAssociationUniqueId'] },
  ]),
];
const byName = (name: string) => MTSS.find((s) => s.name === name) as ReadinessScenario;

describe('countReadyScenarios', () => {
  it('counts a path group as one unit', () => {
    expect(countReadyScenarios(MTSS, {})).toEqual({ successful: 0, total: 6 });
  });

  it('path group satisfied by one completed choice despite a failed one', () => {
    expect(countReadyScenarios(MTSS, { 5: 'failed', 6: 'completed', 1: 'completed' })).toEqual({
      successful: 2,
      total: 6,
    });
  });

  it('counts each SIS scenario as its own unit', () => {
    const sis = [1, 2, 3, 4].map((scenarioId) => ({
      scenarioId,
      pathGroup: null,
      isOptional: false,
    }));
    const statuses: Partial<Record<number, CertScenarioStatus>> = {
      1: 'completed',
      2: 'completed',
      3: 'inprogress',
      4: 'failed',
    };
    expect(countReadyScenarios(sis, statuses)).toEqual({ successful: 2, total: 4 });
  });

  it('counts scenarios missing from the map as not successful', () => {
    const sis = [1, 2].map((scenarioId) => ({ scenarioId, pathGroup: null, isOptional: false }));
    expect(countReadyScenarios(sis, { 1: 'completed' })).toEqual({ successful: 1, total: 2 });
  });
});

describe('a scenario whose pathGroup is undefined', () => {
  it('is its own readiness unit, like one with a null pathGroup', () => {
    const scenarios = [
      { scenarioId: 1, pathGroup: undefined, isOptional: false },
      { scenarioId: 2, pathGroup: undefined, isOptional: false },
    ];
    expect(countReadyScenarios(scenarios, { 1: 'completed' })).toEqual({ successful: 1, total: 2 });
    expect(notRequiredScenarioIds(scenarios, { 1: 'completed' })).toEqual(new Set());
  });
});

describe('notRequiredScenarioIds', () => {
  it('returns the other choice once PATH 2 completed', () => {
    expect(notRequiredScenarioIds(MTSS, { 6: 'completed', 5: 'failed' })).toEqual(new Set([5]));
  });

  it('is empty when no choice completed', () => {
    expect(notRequiredScenarioIds(MTSS, { 5: 'failed' })).toEqual(new Set());
  });

  it('is empty when both choices completed', () => {
    expect(notRequiredScenarioIds(MTSS, { 5: 'completed', 6: 'completed' })).toEqual(new Set());
  });
});

describe('findMissingNeeds', () => {
  const captured = (...capturedVarNames: string[]): ScenarioProgress => ({ capturedVarNames });
  const nonPathStep = { pathGroup: null, pathChoice: null };
  const recordReady = { 3: { status: 'completed' as const, capturedVarNames: [] } };
  const plain = (scenarioName: string) => ({ scenarioName, anyOfPathChoices: [] });
  const STAFF = 'Associate Staff with Intervention Delivery';

  it('reports an untouched needed scenario', () => {
    expect(findMissingNeeds(byName(ASSIGN), nonPathStep, MTSS, {})).toEqual([plain(PUBLISH)]);
  });

  it('is met when the needed vars were captured, even by a failed scenario', () => {
    expect(
      findMissingNeeds(byName(ASSIGN), nonPathStep, MTSS, {
        1: {
          status: 'failed',
          capturedVarNames: [
            'firstInterventionEducationOrganizationId',
            'firstInterventionIdentificationCode',
          ],
        },
      }),
    ).toEqual([]);
  });

  it('need met by a completed scenario even with vars missing', () => {
    const missing = findMissingNeeds(byName(RECOVERY), nonPathStep, MTSS, recordReady);
    expect(missing).not.toContainEqual(plain(RECORD));
  });

  it('groups path needs into one alternative when neither choice captured', () => {
    expect(findMissingNeeds(byName(RECOVERY), nonPathStep, MTSS, recordReady)).toEqual([
      { scenarioName: STAFF, anyOfPathChoices: [1, 2] },
    ]);
  });

  it('treats a null step like a non-path step', () => {
    expect(findMissingNeeds(byName(RECOVERY), null, MTSS, recordReady)).toEqual([
      { scenarioName: STAFF, anyOfPathChoices: [1, 2] },
    ]);
  });

  it('drops the path need once one choice captured its vars', () => {
    expect(
      findMissingNeeds(byName(RECOVERY), nonPathStep, MTSS, {
        ...recordReady,
        6: captured('firstCohortIdentifier', 'firstStaffCohortAssociationUniqueId'),
      }),
    ).toEqual([]);
  });

  it('requires only its own choice for a path step', () => {
    expect(
      findMissingNeeds(byName(RECOVERY), { pathGroup: 'staff-delivery', pathChoice: 1 }, MTSS, {
        ...recordReady,
        6: captured('firstCohortIdentifier', 'firstStaffCohortAssociationUniqueId'),
      }),
    ).toEqual([{ scenarioName: STAFF, anyOfPathChoices: [1] }]);
  });

  it('orders missing needs by catalog display order', () => {
    expect(findMissingNeeds(byName(RECOVERY), nonPathStep, MTSS, {})).toEqual([
      plain(RECORD),
      { scenarioName: STAFF, anyOfPathChoices: [1, 2] },
    ]);
  });

  it('names a needed scenario by its display name', () => {
    const shown = MTSS.map((item) =>
      item.name === PUBLISH ? { ...item, displayName: 'Publish interventions' } : item,
    );
    expect(findMissingNeeds(byName(ASSIGN), nonPathStep, shown, {})).toEqual([
      plain('Publish interventions'),
    ]);
  });

  it('ignores a need naming a scenario outside the catalog', () => {
    const orphan = scenario(9, 'Orphan', [{ scenario: 'Gone', vars: ['x'] }]);
    expect(findMissingNeeds(orphan, nonPathStep, MTSS, {})).toEqual([]);
  });

  it('is empty for a scenario with no needs', () => {
    expect(findMissingNeeds(byName(PUBLISH), nonPathStep, MTSS, {})).toEqual([]);
  });

  it('requires every need repeated on the same scenario', () => {
    const repeated = scenario(9, 'Repeated', [
      { scenario: PUBLISH, vars: ['firstInterventionUniqueId'] },
      { scenario: PUBLISH, vars: ['secondInterventionUniqueId'] },
    ]);
    expect(
      findMissingNeeds(repeated, nonPathStep, MTSS, { 1: captured('firstInterventionUniqueId') }),
    ).toEqual([plain(PUBLISH)]);
  });
});

describe('certStepNeedsMessage', () => {
  const need = (scenarioName: string, anyOfPathChoices: number[] = []) => ({
    scenarioName,
    anyOfPathChoices,
  });

  it('names one scenario in a sentence', () => {
    expect(certStepNeedsMessage([need('A')])).toBe("Run 'A' first.");
  });

  it('names the path choices that would do', () => {
    expect(certStepNeedsMessage([need('Staff', [1, 2])])).toBe(
      "Run 'Staff (PATH 1 or PATH 2)' first.",
    );
  });

  it('lists several scenarios after a lead', () => {
    expect(certStepNeedsMessage([need('A'), need('Staff', [1, 2])])).toBe(
      `${CERT_STEP_NEEDS_LIST_LEAD} 'A', 'Staff (PATH 1 or PATH 2)'.`,
    );
    expect(CERT_STEP_NEEDS_LIST_LEAD).toBe('Run these scenarios first:');
  });

  it('is empty when nothing is missing', () => {
    expect(certStepNeedsMessage([])).toBe('');
  });
});

describe('missingNeedLabel', () => {
  it('is the scenario name, with its path choices when any would do', () => {
    expect(missingNeedLabel({ scenarioName: 'A', anyOfPathChoices: [] })).toBe('A');
    expect(missingNeedLabel({ scenarioName: 'Staff', anyOfPathChoices: [1] })).toBe(
      'Staff (PATH 1)',
    );
  });
});

describe('resolveStepNeeds', () => {
  const recovery = byName(RECOVERY);
  const producers = (step: { pathGroup: string | null; pathChoice: number | null } | null) =>
    resolveStepNeeds(recovery, step, MTSS).map(({ producer }) => producer.name);

  it('finds the producing scenario and vars of each need', () => {
    expect(resolveStepNeeds(byName(ASSIGN), null, MTSS)).toEqual([
      {
        producer: byName(PUBLISH),
        vars: ['firstInterventionEducationOrganizationId', 'firstInterventionIdentificationCode'],
      },
    ]);
  });

  it('keeps both path producers for a step without a path', () => {
    expect(producers(null)).toEqual([RECORD, PATH_1, PATH_2]);
    expect(producers({ pathGroup: null, pathChoice: null })).toEqual([RECORD, PATH_1, PATH_2]);
  });

  it("leaves out the other choice of the step's own path group", () => {
    expect(producers({ pathGroup: 'staff-delivery', pathChoice: 1 })).toEqual([RECORD, PATH_1]);
    expect(producers({ pathGroup: 'staff-delivery', pathChoice: 2 })).toEqual([RECORD, PATH_2]);
  });

  it('keeps both path producers for a step of another path group', () => {
    expect(producers({ pathGroup: 'other', pathChoice: 1 })).toEqual([RECORD, PATH_1, PATH_2]);
  });

  it('leaves out a need naming no scenario', () => {
    const orphan = { ...byName(ASSIGN), needs: [{ scenario: 'Renamed', vars: ['x'] }] };
    expect(resolveStepNeeds(orphan, null, MTSS)).toEqual([]);
  });
});

describe('takenScenarioPathChoices', () => {
  it('maps each path group to its completed choices', () => {
    expect(takenScenarioPathChoices(MTSS, { 1: 'completed', 5: 'completed', 6: 'failed' })).toEqual(
      new Map([['staff-delivery', new Set([1])]]),
    );
  });

  it('is empty when no path scenario completed', () => {
    expect(takenScenarioPathChoices(MTSS, { 1: 'completed', 5: 'inprogress' })).toEqual(new Map());
  });
});

describe('pathTakenInstead', () => {
  const recoveryStep = (stepId: number) =>
    RECOVERY_STEPS.find((step) => step.stepId === stepId) as ReadinessStep;
  const recovery = byName(RECOVERY);

  it('locks the other path scenario once one path scenario completed', () => {
    const statuses = { 5: 'completed', 6: 'inprogress' } as const;
    expect(pathTakenInstead(byName(PATH_2), core(60), [core(60)], [], MTSS, statuses)).toBe(1);
    expect(
      pathTakenInstead(byName(PATH_1), core(50), [core(50)], [], MTSS, statuses),
    ).toBeUndefined();
  });

  it("locks the other choice's steps in a shared scenario once a path scenario completed", () => {
    const statuses = { 6: 'completed' } as const;
    const lockOf = (stepId: number) =>
      pathTakenInstead(recovery, recoveryStep(stepId), RECOVERY_STEPS, [], MTSS, statuses);
    expect(lockOf(13)).toBe(2);
    expect(lockOf(8)).toBeUndefined();
    expect(lockOf(1)).toBeUndefined();
  });

  it("locks the other choice's steps once one choice passed in the shared scenario", () => {
    const lockOf = (stepId: number) =>
      pathTakenInstead(recovery, recoveryStep(stepId), RECOVERY_STEPS, [success(13)], MTSS, {});
    expect(lockOf(8)).toBe(1);
    expect(lockOf(14)).toBe(1);
    expect(lockOf(13)).toBeUndefined();
  });

  it('locks an optional step of the other choice too', () => {
    const optionalOnTwo = { ...onPath(15, 2), isOptional: true };
    const steps = [...RECOVERY_STEPS, optionalOnTwo];
    expect(pathTakenInstead(recovery, optionalOnTwo, steps, [], MTSS, { 5: 'completed' })).toBe(1);
  });

  it('locks nothing before any path is taken', () => {
    expect(
      pathTakenInstead(recovery, recoveryStep(13), RECOVERY_STEPS, [], MTSS, {}),
    ).toBeUndefined();
    expect(pathTakenInstead(byName(PATH_2), core(60), [core(60)], [], MTSS, {})).toBeUndefined();
  });

  it('locks nothing for SIS scenarios and steps', () => {
    const sis = { scenarioId: 100, pathGroup: null, isOptional: false };
    expect(pathTakenInstead(sis, core(1), [core(1)], [failed(1)], [], {})).toBeUndefined();
  });
});

describe('certStepPathTakenMessage', () => {
  it('names the path the vendor completed', () => {
    expect(certStepPathTakenMessage(1)).toBe('Not required: you completed PATH 1.');
  });
});

describe('statusByScenarioIdOf', () => {
  it('keeps the status of each scenario that has one', () => {
    expect(
      statusByScenarioIdOf({
        1: { status: 'completed', capturedVarNames: ['a'] },
        2: { capturedVarNames: ['b'] },
        3: { status: 'failed', capturedVarNames: [] },
      }),
    ).toEqual({ 1: 'completed', 3: 'failed' });
  });
});

describe('scenarioNameWithoutPath', () => {
  const scenario = (
    name: string,
    pathChoice: number | null,
    displayName: string | null = null,
  ) => ({
    name,
    displayName,
    pathChoice,
  });

  it.each([
    ['[PATH 1] Associate Staff with Intervention Delivery', 1],
    ['[PATH 2] Associate Staff with Intervention Delivery', 2],
  ])('removes a leading token from the display name %p', (displayName, pathChoice) => {
    expect(scenarioNameWithoutPath(scenario('x', pathChoice, displayName))).toBe(
      'Associate Staff with Intervention Delivery',
    );
  });

  it.each([1, 2])('removes a trailing token from the folder name, path %p', (pathChoice) => {
    expect(
      scenarioNameWithoutPath(
        scenario(`Associate Staff with Intervention Delivery - [PATH ${pathChoice}]`, pathChoice),
      ),
    ).toBe('Associate Staff with Intervention Delivery');
  });

  it('leaves a scenario without a path choice untouched', () => {
    expect(scenarioNameWithoutPath(scenario('Assign a Student to an Intervention', null))).toBe(
      'Assign a Student to an Intervention',
    );
  });

  it('prefers the display name, like the Scenarios table', () => {
    expect(scenarioNameWithoutPath(scenario('Folder name', null, 'Shown name'))).toBe('Shown name');
  });

  it('handles a long run of whitespace without a token quickly', () => {
    const name = `a${'	'.repeat(50_000)}b`;
    const started = Date.now();
    expect(scenarioNameWithoutPath(scenario(name, 1))).toBe(name);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('stepNameWithoutTokens', () => {
  const step = (name: string, isOptional = false, pathChoice: number | null = null) => ({
    name,
    isOptional,
    pathChoice,
  });

  it.each([
    [
      step('08 - [optional] - 6th StudentInterventionAttendanceEvent is valid', true),
      '08 - 6th StudentInterventionAttendanceEvent is valid',
    ],
    [
      step('13 - [PATH 1] 1st Intervention staffs is valid', false, 1),
      '13 - 1st Intervention staffs is valid',
    ],
    [
      step('08 - [PATH 2] 1st StaffCohortAssociation is deleted', false, 2),
      '08 - 1st StaffCohortAssociation is deleted',
    ],
    [step('[optional] Leading token', true), 'Leading token'],
    [step('Trailing token [PATH 2]', false, 2), 'Trailing token'],
  ])('removes the token the badges show: %p', (input, expected) => {
    expect(stepNameWithoutTokens(input)).toBe(expected);
  });

  it('keeps a token the badges do not show', () => {
    expect(stepNameWithoutTokens(step('08 - [optional] - Not optional in the config'))).toBe(
      '08 - [optional] - Not optional in the config',
    );
  });

  it('handles a long run of whitespace without a token quickly', () => {
    const name = `a${'	'.repeat(50_000)}b`;
    const started = Date.now();
    expect(stepNameWithoutTokens(step(name, true, 1))).toBe(name);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('leaves a plain SIS step name untouched', () => {
    expect(stepNameWithoutTokens(step('01 - 1st Student is valid'))).toBe(
      '01 - 1st Student is valid',
    );
  });
});

const optionalOnPath = (stepId: number, pathChoice: number): ReadinessStep => ({
  ...onPath(stepId, pathChoice),
  isOptional: true,
});
const ALL_OPTIONAL: ReadinessStep[] = [
  optional(1),
  optional(2),
  optionalOnPath(9, 2),
  optionalOnPath(14, 1),
  optionalOnPath(15, 2),
];

describe('isOptionalScenario', () => {
  it('is true only when there are steps and all are optional', () => {
    expect(isOptionalScenario(ALL_OPTIONAL)).toBe(true);
    expect(isOptionalScenario([optional(1), core(2)])).toBe(false);
    expect(isOptionalScenario([])).toBe(false);
  });
});

describe('deriveScenarioStatus for a scenario with no required steps', () => {
  it('is not completed with no runs', () => {
    expect(deriveScenarioStatus(OPTIONAL_SCENARIO, ALL_OPTIONAL, [])).toBe('inprogress');
  });
  it('is in progress after one passing step', () => {
    expect(deriveScenarioStatus(OPTIONAL_SCENARIO, ALL_OPTIONAL, [success(1)])).toBe('inprogress');
  });
  it('completes when every step of one path choice and the plain steps passed', () => {
    expect(
      deriveScenarioStatus(OPTIONAL_SCENARIO, ALL_OPTIONAL, [success(1), success(2), success(14)]),
    ).toBe('completed');
  });
  it('fails on a failed plain step', () => {
    expect(deriveScenarioStatus(OPTIONAL_SCENARIO, ALL_OPTIONAL, [success(1), failed(2)])).toBe(
      'failed',
    );
  });
  it('ignores a failure on the choice the path scenarios did not take', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(
      deriveScenarioStatus(
        OPTIONAL_SCENARIO,
        ALL_OPTIONAL,
        [success(1), success(2), success(14), failed(9)],
        taken,
      ),
    ).toBe('completed');
  });
});

describe('pathTakenInstead for a scenario with no required steps', () => {
  const recoveryLikeScenario = {
    scenarioId: 99,
    pathGroup: null,
    pathChoice: null,
    isOptional: true,
  };

  it('locks the untaken path choice steps once a path scenario took PATH 1', () => {
    const statuses = { 5: 'completed' } as const;
    const lockOf = (stepId: number) =>
      pathTakenInstead(
        recoveryLikeScenario,
        ALL_OPTIONAL.find((step) => step.stepId === stepId) as ReadinessStep,
        ALL_OPTIONAL,
        [],
        MTSS,
        statuses,
      );
    expect(lockOf(9)).toBe(1);
    expect(lockOf(14)).toBeUndefined();
  });
});

describe('notRequiredStepIds for a scenario with no required steps', () => {
  it('returns the other choice once the path scenarios took PATH 1', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(notRequiredStepIds(OPTIONAL_SCENARIO, ALL_OPTIONAL, [], taken)).toEqual(
      new Set([9, 15]),
    );
  });
});

describe('countReadyScenarios with an optional scenario', () => {
  it('leaves it out of both counts, whatever its status', () => {
    const scenarios = [
      { scenarioId: 1, pathGroup: null, isOptional: false },
      { scenarioId: 2, pathGroup: null, isOptional: true },
    ];
    expect(countReadyScenarios(scenarios, { 1: 'completed' })).toEqual({ successful: 1, total: 1 });
    expect(countReadyScenarios(scenarios, { 1: 'completed', 2: 'failed' })).toEqual({
      successful: 1,
      total: 1,
    });
  });
});

describe("the scenario's stored isOptional flag decides, not its steps", () => {
  it('treats every step as required in an optional scenario that also lists a required step', () => {
    const steps = [...ALL_OPTIONAL, core(20)];
    expect(deriveScenarioStatus(OPTIONAL_SCENARIO, steps, [success(20), failed(1)])).toBe('failed');
  });

  it('leaves optional steps optional in a required scenario whose steps are all optional', () => {
    expect(deriveScenarioStatus(REQUIRED_SCENARIO, ALL_OPTIONAL, [failed(1)])).toBe('completed');
  });

  it('marks the untaken choice not required only when the scenario is optional', () => {
    const taken = new Map([['staff-delivery', new Set([1])]]);
    expect(notRequiredStepIds(REQUIRED_SCENARIO, ALL_OPTIONAL, [], taken)).toEqual(new Set());
  });

  it('locks the untaken choice in pathTakenInstead only when the scenario is optional', () => {
    const step = ALL_OPTIONAL.find((candidate) => candidate.stepId === 9) as ReadinessStep;
    const scenario = { scenarioId: 99, pathGroup: null };
    const lockFor = (isOptional: boolean) =>
      pathTakenInstead({ ...scenario, isOptional }, step, ALL_OPTIONAL, [], MTSS, {
        5: 'completed',
      });
    expect(lockFor(true)).toBe(1);
    expect(lockFor(false)).toBeUndefined();
  });
});

describe('takenScenarioPathChoices with an optional path scenario', () => {
  it('never lets a completed optional scenario lock the path', () => {
    const scenarios = [
      { scenarioId: 1, pathGroup: 'g', pathChoice: 1, isOptional: true },
      { scenarioId: 2, pathGroup: 'g', pathChoice: 2, isOptional: false },
    ];
    expect(takenScenarioPathChoices(scenarios, { 1: 'completed' })).toEqual(new Map());
    expect(takenScenarioPathChoices(scenarios, { 1: 'completed', 2: 'completed' })).toEqual(
      new Map([['g', new Set([2])]]),
    );
  });
});
