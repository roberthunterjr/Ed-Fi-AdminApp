import 'reflect-metadata';
import { CertificationScenarioProgressService } from './certification-scenario-progress.service';

const rawBuilder = (rows: unknown[]) => {
  const builder: Record<string, jest.Mock> = {};
  for (const method of ['innerJoin', 'select', 'addSelect', 'where']) {
    builder[method] = jest.fn().mockReturnValue(builder);
  }
  builder.getRawMany = jest.fn().mockResolvedValue(rows);
  return builder;
};

const setup = (scenarios: unknown[], completed: unknown[]) => {
  const scenarioBuilder = rawBuilder(scenarios);
  const completedBuilder = rawBuilder(completed);
  const service = new CertificationScenarioProgressService(
    { createQueryBuilder: jest.fn().mockReturnValue(scenarioBuilder) } as never,
    { createQueryBuilder: jest.fn().mockReturnValue(completedBuilder) } as never,
  );
  return { service, scenarioBuilder, completedBuilder };
};

const run = (certificationRunId: number, catalogVersionId: number | null) =>
  ({ certificationRunId, catalogVersionId }) as never;

describe('CertificationScenarioProgressService.progressByRun', () => {
  it('counts the completed scenarios out of the enabled ones of the run catalog version', async () => {
    const { service } = setup(
      [
        { catalogVersionId: '5', scenarioId: '1', pathGroup: null },
        { catalogVersionId: '5', scenarioId: '2', pathGroup: null },
        { catalogVersionId: '5', scenarioId: '3', pathGroup: null },
      ],
      [
        { runId: '10', scenarioId: '1' },
        { runId: '10', scenarioId: '2' },
        { runId: '11', scenarioId: '3' },
      ],
    );
    const progress = await service.progressByRun([run(10, 5), run(11, 5)]);
    expect(progress.get(10)).toEqual({ successful: 2, total: 3 });
    expect(progress.get(11)).toEqual({ successful: 1, total: 3 });
  });

  it('leaves an optional scenario out of the total and of the completed count', async () => {
    const { service } = setup(
      [
        { catalogVersionId: '5', scenarioId: '1', pathGroup: null, isOptional: false },
        { catalogVersionId: '5', scenarioId: '2', pathGroup: null, isOptional: true },
      ],
      [{ runId: '10', scenarioId: '1' }],
    );
    const progress = await service.progressByRun([run(10, 5)]);
    expect(progress.get(10)).toEqual({ successful: 1, total: 1 });
  });

  it('counts a scenario whose isOptional comes back as 0 or false as required', async () => {
    const { service } = setup(
      [
        { catalogVersionId: '5', scenarioId: '1', pathGroup: null, isOptional: 0 },
        { catalogVersionId: '5', scenarioId: '2', pathGroup: null, isOptional: false },
        { catalogVersionId: '5', scenarioId: '3', pathGroup: null, isOptional: 1 },
      ],
      [{ runId: '10', scenarioId: '1' }],
    );
    const progress = await service.progressByRun([run(10, 5)]);
    expect(progress.get(10)).toEqual({ successful: 1, total: 2 });
  });

  it('gives 0 of 0 to a run with no catalog version', async () => {
    const { service } = setup([], []);
    const progress = await service.progressByRun([run(10, null)]);
    expect(progress.get(10)).toEqual({ successful: 0, total: 0 });
  });

  it('queries nothing when there are no runs', async () => {
    const { service, completedBuilder } = setup([], []);
    await expect(service.progressByRun([])).resolves.toEqual(new Map());
    expect(completedBuilder.getRawMany).not.toHaveBeenCalled();
  });

  it('narrows the completed scenarios to the team when given one', async () => {
    const { service, completedBuilder } = setup([], []);
    await service.progressByRun([run(10, 5)], 2);
    expect(completedBuilder.innerJoin).toHaveBeenCalled();
    expect(completedBuilder.where.mock.calls[0][0]).toContain('run.teamId = :teamId');
  });

  it('reads the completed scenarios of every team when given none', async () => {
    const { service, completedBuilder } = setup([], []);
    await service.progressByRun([run(10, 5)]);
    expect(completedBuilder.innerJoin).not.toHaveBeenCalled();
    expect(completedBuilder.where.mock.calls[0][0]).not.toContain('teamId');
  });
});
