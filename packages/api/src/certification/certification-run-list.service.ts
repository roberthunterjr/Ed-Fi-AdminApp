import { CertificationQueueListDto } from '@edanalytics/models';
import { CertificationRun } from '@edanalytics/models-server';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { toRunRow } from './certification-run-row';
import { CertificationScenarioProgressService } from './certification-scenario-progress.service';

/** Every certification run across all teams, for the global review queue. */
@Injectable()
export class CertificationRunListService {
  constructor(
    @InjectRepository(CertificationRun)
    private readonly runRepository: Repository<CertificationRun>,
    private readonly scenarioProgressService: CertificationScenarioProgressService,
  ) {}

  /** Runs in the order the query returns them; the table handles sorting. */
  async getRuns(): Promise<CertificationQueueListDto> {
    const runs = await this.runRepository
      .createQueryBuilder('run')
      .leftJoinAndSelect('run.team', 'team')
      .leftJoinAndSelect('run.edfiTenant', 'edfiTenant')
      .leftJoinAndSelect('edfiTenant.sbEnvironment', 'sbEnvironment')
      .leftJoinAndSelect('run.ods', 'ods')
      .getMany();
    const progressByRun = await this.scenarioProgressService.progressByRun(runs);
    const rows = runs.map((run) => {
      const { successful, total } = progressByRun.get(run.certificationRunId) ?? {
        successful: 0,
        total: 0,
      };
      return { ...toRunRow(run), scenariosSucceeded: successful, scenariosTotal: total };
    });
    return { rows, total: rows.length };
  }
}
