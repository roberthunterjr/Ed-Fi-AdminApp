import { CERT_SCENARIO_STATUS, countReadyScenarios } from '@edanalytics/models';
import {
  CertificationRun,
  CertificationRunScenario,
  ScenarioCatalog,
} from '@edanalytics/models-server';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

/** What a raw `COUNT(*)` or ID column holds: pgsql returns strings, mssql numbers. */
type DbCount = number | string;
const toCount = (value: DbCount) => Number(value);
const toFlag = (value: boolean | number) => value === true || value === 1;

type GroupedScenario = Parameters<typeof countReadyScenarios>[0][number];

export interface ScenarioProgress {
  successful: number;
  total: number;
}

/** How many of a run's scenarios succeeded, out of those its catalog version enables. */
@Injectable()
export class CertificationScenarioProgressService {
  constructor(
    @InjectRepository(ScenarioCatalog)
    private readonly scenarioRepository: Repository<ScenarioCatalog>,
    @InjectRepository(CertificationRunScenario)
    private readonly runScenarioRepository: Repository<CertificationRunScenario>,
  ) {}

  /** `teamId` narrows the completed-scenario query to one team; leave it out for every team. */
  async progressByRun(
    runs: CertificationRun[],
    teamId?: number,
  ): Promise<Map<number, ScenarioProgress>> {
    if (runs.length === 0) return new Map();
    const [scenariosByCatalog, completedByRun] = await Promise.all([
      this.findEnabledScenariosByCatalog(runs),
      this.findCompletedScenarioIdsByRun(teamId),
    ]);
    return new Map(
      runs.map((run) => [
        run.certificationRunId,
        countReadyScenarios(
          run.catalogVersionId === null ? [] : (scenariosByCatalog.get(run.catalogVersionId) ?? []),
          Object.fromEntries(
            (completedByRun.get(run.certificationRunId) ?? []).map((id) => [
              id,
              CERT_SCENARIO_STATUS.completed,
            ]),
          ),
        ),
      ]),
    );
  }

  private async findEnabledScenariosByCatalog(
    runs: CertificationRun[],
  ): Promise<Map<number, GroupedScenario[]>> {
    const catalogVersionIds = [
      ...new Set(runs.map((run) => run.catalogVersionId).filter((id): id is number => id !== null)),
    ];
    if (catalogVersionIds.length === 0) return new Map();
    const rows = await this.scenarioRepository
      .createQueryBuilder('scenario')
      .innerJoin('scenario.domain', 'domain')
      .select('domain.catalogVersionId', 'catalogVersionId')
      .addSelect('scenario.scenarioId', 'scenarioId')
      .addSelect('scenario.pathGroup', 'pathGroup')
      .addSelect('scenario.isOptional', 'isOptional')
      .where(
        'scenario.isEnabled = :enabled AND domain.isEnabled = :enabled AND domain.catalogVersionId IN (:...catalogVersionIds)',
        { enabled: true, catalogVersionIds },
      )
      .getRawMany<{
        catalogVersionId: DbCount;
        scenarioId: DbCount;
        pathGroup: string | null;
        isOptional: boolean | number;
      }>();
    const byCatalog = new Map<number, GroupedScenario[]>();
    for (const row of rows) {
      const catalogVersionId = toCount(row.catalogVersionId);
      byCatalog.set(catalogVersionId, [
        ...(byCatalog.get(catalogVersionId) ?? []),
        {
          scenarioId: toCount(row.scenarioId),
          pathGroup: row.pathGroup,
          isOptional: toFlag(row.isOptional),
        },
      ]);
    }
    return byCatalog;
  }

  /** Filters by team, not by run IDs, which would overflow mssql's parameter limit on a long history. */
  private async findCompletedScenarioIdsByRun(teamId?: number): Promise<Map<number, number[]>> {
    const selected = this.runScenarioRepository
      .createQueryBuilder('runScenario')
      .select('runScenario.certificationRunId', 'runId')
      .addSelect('runScenario.scenarioId', 'scenarioId');
    const query =
      teamId === undefined
        ? selected.where('runScenario.status = :status', { status: CERT_SCENARIO_STATUS.completed })
        : selected
            .innerJoin('runScenario.certificationRun', 'run')
            .where('run.teamId = :teamId AND runScenario.status = :status', {
              teamId,
              status: CERT_SCENARIO_STATUS.completed,
            });
    const rows = await query.getRawMany<{ runId: DbCount; scenarioId: DbCount }>();
    const byRun = new Map<number, number[]>();
    for (const row of rows) {
      const runId = toCount(row.runId);
      byRun.set(runId, [...(byRun.get(runId) ?? []), toCount(row.scenarioId)]);
    }
    return byRun;
  }
}
