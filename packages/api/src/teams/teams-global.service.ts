import { GetUserDto, PostTeamDto, PutTeamDto } from '@edanalytics/models';
import { CertificationRun, Team } from '@edanalytics/models-server';
import { Injectable } from '@nestjs/common';
import { InjectEntityManager, InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { applyDtoUpdates, throwNotFound, withoutId } from '../utils';

@Injectable()
export class TeamsGlobalService {
  constructor(
    @InjectRepository(Team)
    private teamsRepository: Repository<Team>,
    @InjectEntityManager()
    private readonly entityManager: EntityManager,
  ) {}
  create(createTeamDto: PostTeamDto) {
    return this.teamsRepository.save(this.teamsRepository.create(withoutId(createTeamDto)));
  }

  async findOne(id: number) {
    return this.teamsRepository.findOneByOrFail({ id });
  }

  async update(id: number, updateTeamDto: PutTeamDto) {
    const old = await this.findOne(id);
    const updated = applyDtoUpdates(old, updateTeamDto, ['name', 'modifiedById']);
    return this.teamsRepository.save(updated);
  }

  async remove(id: number, _user: GetUserDto) {
    const old = await this.findOne(id).catch(throwNotFound);
    await this.entityManager.transaction(async (em) => {
      // SQL Server uses NO ACTION for this FK; retain the runs without their deleted team.
      await em.getRepository(CertificationRun).update({ teamId: id }, { teamId: null });
      await em.getRepository(Team).remove(old);
    });
    return undefined;
  }
}
