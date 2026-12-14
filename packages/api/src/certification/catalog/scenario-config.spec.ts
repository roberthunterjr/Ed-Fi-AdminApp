import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EMPTY_SCENARIO_CONFIG, ScenarioConfigError, readScenarioConfig } from './scenario-config';

const STEP = '08 - [optional] - 6th StudentInterventionAttendanceEvent is valid.bru';

describe('readScenarioConfig', () => {
  let dir: string;
  const write = (content: unknown) =>
    fs.writeFileSync(
      path.join(dir, 'scenario.config.json'),
      typeof content === 'string' ? content : JSON.stringify(content),
    );

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scenario-config-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('returns defaults when the file is missing', () => {
    expect(readScenarioConfig(dir)).toEqual(EMPTY_SCENARIO_CONFIG);
  });

  it('reads scenario path', () => {
    write({ version: 1, path: { group: 'staff-delivery', choice: 2 } });
    expect(readScenarioConfig(dir).path).toEqual({ group: 'staff-delivery', choice: 2 });
  });

  it('reads needs and provides', () => {
    write({
      $schema: '../schemas/scenario-config.schema.json',
      version: 1,
      needs: [
        {
          scenario: 'Publish and Maintain Intervention Definitions',
          vars: ['firstInterventionEducationOrganizationId', 'firstInterventionIdentificationCode'],
        },
        {
          scenario: 'Assign a Student to an Intervention',
          vars: ['firstStudentInterventionAssociationStudentUniqueId'],
        },
      ],
      provides: ['firstStudentInterventionAttendanceEventUniqueId'],
    });
    const config = readScenarioConfig(dir);
    expect(config.needs).toHaveLength(2);
    expect(config.needs[1].vars).toEqual(['firstStudentInterventionAssociationStudentUniqueId']);
    expect(config.provides[0]).toBe('firstStudentInterventionAttendanceEventUniqueId');
  });

  it('reads optional and step path', () => {
    write({
      version: 1,
      steps: {
        [STEP]: { optional: true },
        'other.bru': { path: { group: 'g', choice: 1 } },
      },
    });
    const { steps } = readScenarioConfig(dir);
    expect(steps[STEP]).toEqual({ optional: true, path: null });
    expect(steps['other.bru']).toEqual({ optional: false, path: { group: 'g', choice: 1 } });
  });

  it('throws ScenarioConfigError on invalid JSON', () => {
    write('{ nope');
    expect(() => readScenarioConfig(dir)).toThrow(ScenarioConfigError);
    expect(() => readScenarioConfig(dir)).toThrow(path.join(dir, 'scenario.config.json'));
  });

  it.each([
    ['needs not an array', { version: 1, needs: 'x' }],
    ['path.choice 0', { version: 1, path: { group: 'g', choice: 0 } }],
    ['provides not strings', { version: 1, provides: [1] }],
    ['missing version', { provides: [] }],
    ['version 0', { version: 0 }],
    ['unknown top-level key', { version: 1, extra: true }],
    ['unknown step key', { version: 1, steps: { 'a.bru': { foo: 1 } } }],
    ['unknown need key', { version: 1, needs: [{ scenario: 's', vars: [], x: 1 }] }],
    ['unknown path key', { version: 1, path: { group: 'g', choice: 1, x: 1 } }],
  ])('throws ScenarioConfigError on wrong shape: %s', (_name, content) => {
    write(content);
    expect(() => readScenarioConfig(dir)).toThrow(ScenarioConfigError);
    expect(() => readScenarioConfig(dir)).toThrow(path.join(dir, 'scenario.config.json'));
  });
});

describe('real MTSS v5 scenario configs', () => {
  const fixturesRoot = path.join(__dirname, '__fixtures__', 'mtss-v5-configs');
  const configOf = (scenario: string) => readScenarioConfig(path.join(fixturesRoot, scenario));

  it('parses every real MTSS v5 scenario.config.json', () => {
    const scenarios = fs.readdirSync(fixturesRoot);
    expect(scenarios).toHaveLength(7);
    for (const scenario of scenarios) {
      expect(() => configOf(scenario)).not.toThrow();
    }

    expect(configOf('Associate Staff with Intervention Delivery - [PATH 1]').path).toEqual({
      group: 'staff-delivery',
      choice: 1,
    });
    expect(configOf('Associate Staff with Intervention Delivery - [PATH 2]').path).toEqual({
      group: 'staff-delivery',
      choice: 2,
    });
    expect(configOf('Record Intervention Participation Events').steps[STEP]).toMatchObject({
      optional: true,
    });
  });

  it('gives every step path a group that a scenario path declares', () => {
    const configs = fs.readdirSync(fixturesRoot).map(configOf);
    const scenarioGroups = new Set(configs.map((config) => config.path?.group).filter(Boolean));
    const stepGroups = configs.flatMap((config) =>
      Object.values(config.steps).flatMap((step) => (step.path ? [step.path.group] : [])),
    );
    expect(stepGroups.length).toBeGreaterThan(0);
    for (const group of stepGroups) expect(scenarioGroups).toContain(group);
  });
});
