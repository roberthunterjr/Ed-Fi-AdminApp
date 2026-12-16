import 'reflect-metadata';
import { ReadinessScenario } from '@edanalytics/models';
import { pickNeededVars, restoredStepVars, withoutUnchangedInjected } from './needed-vars';

const scenario = (
  scenarioId: number,
  name: string,
  overrides: Partial<ReadinessScenario> = {},
): ReadinessScenario => ({
  scenarioId,
  name,
  displayOrder: scenarioId,
  pathGroup: null,
  pathChoice: null,
  needs: [],
  isOptional: false,
  ...overrides,
});

const publish = scenario(1, 'Publish');
const pathOne = scenario(2, 'Staff [PATH 1]', { pathGroup: 'staff-delivery', pathChoice: 1 });
const pathTwo = scenario(3, 'Staff [PATH 2]', { pathGroup: 'staff-delivery', pathChoice: 2 });
const consumer = scenario(4, 'Record', {
  needs: [
    { scenario: 'Publish', vars: ['interventionId'] },
    { scenario: 'Staff [PATH 1]', vars: ['staffId'] },
    { scenario: 'Staff [PATH 2]', vars: ['staffId', 'sectionId'] },
  ],
});
const catalog = [publish, pathOne, pathTwo, consumer];

describe('pickNeededVars', () => {
  const pathOneStep = { pathGroup: 'staff-delivery', pathChoice: 1 };
  const pathTwoStep = { pathGroup: 'staff-delivery', pathChoice: 2 };
  const bothPaths = {
    2: { staffId: 'S1' },
    3: { staffId: 'S2', sectionId: 'C2' },
  };

  it('picks only the listed vars of the named scenarios', () => {
    expect(
      pickNeededVars(consumer, null, catalog, {
        1: { interventionId: 'I1', unlisted: 'secret' },
        2: { staffId: 'S1', other: 'x' },
      }),
    ).toEqual({ interventionId: 'I1', staffId: 'S1' });
  });

  it('leaves out the vars of a scenario that has not captured anything', () => {
    expect(pickNeededVars(consumer, null, catalog, { 2: { staffId: 'S1' }, 1: null })).toEqual({
      staffId: 'S1',
    });
  });

  it('takes the vars of any path choice that has them for a step outside the path group', () => {
    expect(
      pickNeededVars(consumer, null, catalog, { 3: { staffId: 'S2', sectionId: 'C2' } }),
    ).toEqual({ staffId: 'S2', sectionId: 'C2' });
  });

  it('gives a path step only the values of its own path choice', () => {
    expect(pickNeededVars(consumer, pathOneStep, catalog, bothPaths, { 3: 'completed' })).toEqual({
      staffId: 'S1',
    });
    expect(pickNeededVars(consumer, pathTwoStep, catalog, bothPaths)).toEqual({
      staffId: 'S2',
      sectionId: 'C2',
    });
  });

  it('prefers the earlier choice in display order when no choice is completed', () => {
    expect(pickNeededVars(consumer, null, catalog, bothPaths)).toEqual({
      staffId: 'S1',
      sectionId: 'C2',
    });
  });

  it('prefers a completed choice whatever the order of the needs', () => {
    const reordered = { ...consumer, needs: [...consumer.needs].reverse() };
    expect(pickNeededVars(consumer, null, catalog, bothPaths, { 3: 'completed' })).toEqual({
      staffId: 'S2',
      sectionId: 'C2',
    });
    expect(pickNeededVars(reordered, null, catalog, bothPaths, { 2: 'completed' })).toEqual({
      staffId: 'S1',
      sectionId: 'C2',
    });
  });

  describe('when a later scenario re-captures a value an earlier one published', () => {
    const recovery = scenario(5, 'Recovery', {
      needs: [
        { scenario: 'Publish', vars: ['interventionId', 'endDate'] },
        { scenario: 'Staff [PATH 1]', vars: ['endDate'] },
        { scenario: 'Staff [PATH 2]', vars: ['sectionId'] },
      ],
    });
    const withRecovery = [...catalog, recovery];
    const captured = {
      1: { interventionId: 'I1', endDate: '2026-06-01' },
      2: { endDate: '2026-07-01' },
      3: { endDate: '2026-08-01', sectionId: 'C2' },
    };

    it("takes the taken path's newer value over Publish's", () => {
      expect(
        pickNeededVars(recovery, null, withRecovery, captured, { 1: 'completed', 2: 'completed' }),
      ).toEqual({
        interventionId: 'I1',
        endDate: '2026-07-01',
        sectionId: 'C2',
      });
    });

    it('takes the newer value of a path that captured it before completing', () => {
      expect(pickNeededVars(recovery, null, withRecovery, captured, { 1: 'completed' })).toEqual({
        interventionId: 'I1',
        endDate: '2026-07-01',
        sectionId: 'C2',
      });
    });

    it("falls back to Publish's value when the other path was taken", () => {
      expect(
        pickNeededVars(recovery, null, withRecovery, captured, { 1: 'completed', 3: 'completed' }),
      ).toEqual({
        interventionId: 'I1',
        endDate: '2026-06-01',
        sectionId: 'C2',
      });
    });

    it("ranks an untaken path's value below every other producer's", () => {
      const needsFromPathTwo = {
        ...recovery,
        needs: [...recovery.needs, { scenario: 'Staff [PATH 2]', vars: ['endDate'] }],
      };
      expect(
        pickNeededVars(needsFromPathTwo, null, withRecovery, captured, {
          1: 'completed',
          2: 'completed',
        }),
      ).toEqual({ interventionId: 'I1', endDate: '2026-07-01', sectionId: 'C2' });
      expect(
        pickNeededVars(
          needsFromPathTwo,
          null,
          withRecovery,
          { ...captured, 2: {} },
          { 2: 'completed' },
        ),
      ).toEqual({ interventionId: 'I1', endDate: '2026-06-01', sectionId: 'C2' });
    });
  });

  it('returns nothing for a scenario without needs', () => {
    expect(pickNeededVars(publish, null, catalog, { 1: { interventionId: 'I1' } })).toEqual({});
  });
});

describe('restoredStepVars', () => {
  it("starts from the needed values with the scenario's own values winning", () => {
    expect(restoredStepVars({ staffId: 'needed', cohortId: 'C1' }, { staffId: 'own' })).toEqual({
      staffId: 'own',
      cohortId: 'C1',
    });
  });
});

describe('withoutUnchangedInjected', () => {
  const injected = { staffId: 'S1', interventionId: 'I1' };

  it('drops an injected key whose value did not change', () => {
    expect(withoutUnchangedInjected({ staffId: 'S1', own: 'o' }, injected, [])).toEqual({
      own: 'o',
    });
  });

  it('keeps an injected key the scenario changed', () => {
    expect(withoutUnchangedInjected({ staffId: 'S9' }, injected, [])).toEqual({ staffId: 'S9' });
  });

  it('keeps an injected key the scenario provides itself', () => {
    expect(withoutUnchangedInjected({ staffId: 'S1' }, injected, ['staffId'])).toEqual({
      staffId: 'S1',
    });
  });

  it("keeps the scenario's own keys", () => {
    expect(withoutUnchangedInjected({ own: 'o', count: 2 }, injected, [])).toEqual({
      own: 'o',
      count: 2,
    });
  });
});
