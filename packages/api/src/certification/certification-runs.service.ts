import {
  CERT_FORMER_REVIEWER_NAME,
  CERT_FORMER_USER_NAME,
  CERT_REVIEW_DECISION,
  CertReviewDecision,
  CERT_MODEL,
  CERT_RUN_EVENT,
  CERT_RUN_STATUS,
  CertificationLatestRunDto,
  CertificationRunCommentDto,
  CertificationRunDto,
  CertificationRunHistoryRowDto,
  CertificationRunEventPageDto,
  CertModel,
  CERT_SYSTEM_ACTOR_NAME,
  Ids,
  SUPPORTED_CERT_MODELS,
  canExecuteSteps,
  isOpenRunStatus,
  toCertificationLatestRunDto,
  toCertificationRunCommentDto,
  toCertificationRunDto,
  toCertificationRunHistoryDto,
  toCertificationRunEventPageDto,
} from '@edanalytics/models';
import {
  CatalogVersion,
  CertificationRun,
  CertificationRunComment,
  CertificationRunEvent,
  EdfiTenant,
  Ods,
  SbEnvironment,
  User,
} from '@edanalytics/models-server';
import { ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { checkId } from '../auth/helpers/where-ids';
import { ValidationHttpException } from '../utils';
import { ArtifactService } from './artifact/artifact.service';
import { CatalogService } from './catalog/catalog.service';
import {
  CertificationScenarioProgressService,
  ScenarioProgress,
} from './certification-scenario-progress.service';
import { CERT_RUN_MESSAGES, openRunWhere } from './certification.service';
import {
  CertificationRuntimeFailedException,
  catalogUnavailableError,
  runtimeUnavailableError,
} from './runtime-unavailable';

export interface CreateRunParams {
  teamId: number;
  sbEnvironment: SbEnvironment;
  edfiTenant: EdfiTenant;
  odsId: number;
  certificationModel: CertModel;
  /** The signed-in user, recorded as the run's creator. */
  userId: number;
}

export interface FindTeamRunParams {
  runId: number;
  teamId: number;
  /** Given by the tenant-scoped routes, so a run can't be read through another tenant's URL. */
  edfiTenantId?: number;
  /** The data stores the user's certification privilege covers in the given (the run's) tenant. */
  validOdsIds: (edfiTenantId: number) => Ids | undefined;
}

/** Starts certification runs and finds them for a team (AC-651). */
@Injectable()
export class CertificationRunsService {
  constructor(
    private readonly artifactService: ArtifactService,
    private readonly catalogService: CatalogService,
    @InjectRepository(CertificationRun)
    private readonly runRepository: Repository<CertificationRun>,
    @InjectRepository(Ods)
    private readonly odsRepository: Repository<Ods>,
    @InjectRepository(CatalogVersion)
    private readonly catalogVersionRepository: Repository<CatalogVersion>,
    @InjectRepository(CertificationRunComment)
    private readonly commentRepository: Repository<CertificationRunComment>,
    private readonly scenarioProgressService: CertificationScenarioProgressService,
    @InjectRepository(CertificationRunEvent)
    private readonly eventRepository: Repository<CertificationRunEvent>,
    private readonly dataSource: DataSource,
  ) {}

  /** One page of a run's history, newest first, with who did each change and the comment it carried. */
  async findRunEvents(
    runId: number,
    page: { offset: number; limit: number },
  ): Promise<CertificationRunEventPageDto> {
    // Entries have no FK to user, so the user is joined by condition and may be missing.
    const [events, total] = await this.eventRepository
      .createQueryBuilder('event')
      .leftJoinAndMapOne('event.user', User, 'user', 'user.id = event.userId')
      .leftJoinAndMapOne('event.comment', 'event.comment', 'comment')
      .where('event.certificationRunId = :runId', { runId })
      // Ids are in order: a run's transitions are serialized by the guarded status update.
      .orderBy('event.certificationRunEventId', 'DESC')
      .offset(page.offset)
      .limit(page.limit)
      .getManyAndCount();

    return toCertificationRunEventPageDto({
      total,
      items: events.map((event) => {
        const { user } = event as CertificationRunEvent & { user?: User | null };
        return {
          eventId: event.certificationRunEventId,
          event: event.event,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          createdAt: event.createdAt.toISOString(),
          actorName:
            event.userId === null
              ? CERT_SYSTEM_ACTOR_NAME
              : (user?.displayName ?? CERT_FORMER_USER_NAME),
          comment: event.comment?.text ?? null,
        };
      }),
    });
  }

  async findTeamRunHistory(
    params: Pick<FindTeamRunParams, 'teamId' | 'validOdsIds'>,
  ): Promise<CertificationRunHistoryRowDto[]> {
    const allRuns = await this.runRepository.find({
      where: { teamId: params.teamId, odsId: Not(IsNull()) },
      relations: { ods: true, edfiTenant: { sbEnvironment: true } },
      order: { createdAt: 'DESC', certificationRunId: 'DESC' },
    });
    const runs = allRuns.filter((run) => {
      const ids = params.validOdsIds(run.edfiTenantId);
      return ids !== undefined && run.odsId !== null && checkId(run.odsId, ids);
    });
    if (runs.length === 0) return [];

    const progressByRun = await this.scenarioProgressService.progressByRun(runs, params.teamId);

    return toCertificationRunHistoryDto(
      runs.map((run) => {
        const { successful, total } = progressByRun.get(run.certificationRunId) as ScenarioProgress;
        return {
          runId: run.certificationRunId,
          edfiTenantId: run.edfiTenantId,
          odsId: run.odsId as number,
          environmentName: run.edfiTenant?.sbEnvironment?.displayName ?? '',
          tenantName: run.edfiTenant?.displayName ?? '',
          dataStoreName: run.ods?.displayName ?? '',
          certificationModel: run.certificationModel,
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          completedScenarios: successful,
          totalScenarios: total,
        };
      }),
    );
  }

  async findRunComments(runId: number): Promise<CertificationRunCommentDto[]> {
    const comments = await this.commentRepository.find({
      where: {
        certificationRunId: runId,
        text: Not(IsNull()),
        decision: In(Object.values(CERT_REVIEW_DECISION)),
      },
      relations: { author: true },
      order: { createdAt: 'DESC', certificationRunCommentId: 'DESC' },
    });
    return comments.map((comment) =>
      toCertificationRunCommentDto({
        commentId: comment.certificationRunCommentId,
        createdAt: comment.createdAt.toISOString(),
        reviewerName: comment.author?.displayName ?? CERT_FORMER_REVIEWER_NAME,
        // The query above only returns reviewer decisions, never a withdrawal.
        decision: comment.decision as CertReviewDecision,
        text: comment.text,
      }),
    );
  }

  /** Only a catalog sync that hasn't finished is worth retrying (503); any other miss is a 400. */
  private async catalogMissError(
    certificationModel: CertModel,
    currentRef: string,
    odsDsVersion: string | undefined,
  ): Promise<HttpException> {
    const activeForArtifact = { isActive: true, artifactVersion: currentRef };
    const modelHasCatalog = await this.catalogVersionRepository.findOne({
      where: { ...activeForArtifact, certificationType: certificationModel },
    });
    if (modelHasCatalog) {
      return new ValidationHttpException(CERT_RUN_MESSAGES.unsupportedDataStandard(odsDsVersion));
    }
    const artifactHasCatalog = await this.catalogVersionRepository.findOne({
      where: activeForArtifact,
    });
    if (artifactHasCatalog) {
      return new ValidationHttpException({
        field: 'certificationModel',
        message: CERT_RUN_MESSAGES.unsupportedModel,
      });
    }
    return catalogUnavailableError(this.catalogService.syncState);
  }

  /**
   * Creates a Draft run of one Certification Model on one data store. A data store has at most
   * one open run per model, so a second one is refused with 409.
   */
  async createRun(params: CreateRunParams): Promise<CertificationRunDto> {
    const { teamId, sbEnvironment, edfiTenant, odsId, certificationModel, userId } = params;
    if (!SUPPORTED_CERT_MODELS.includes(certificationModel)) {
      throw new ValidationHttpException({
        field: 'certificationModel',
        message: CERT_RUN_MESSAGES.unsupportedModel,
      });
    }
    const ods = await this.odsRepository.findOneBy({ id: odsId, edfiTenantId: edfiTenant.id });
    if (!ods) throw new NotFoundException();

    // The run records the catalog it was started with; without one there are no scenarios to run.
    const currentRef = this.artifactService.currentRef;
    if (!currentRef) throw new CertificationRuntimeFailedException();
    const { runtimeState } = this.artifactService;
    if (runtimeState !== 'ready') throw runtimeUnavailableError(runtimeState);
    // Catalogs are named by data standard major (v5), so the environment picks its own. Taking
    // whichever is newest would give a 6.x environment a run with no scenarios that fit it.
    const major = Number.parseInt(sbEnvironment.odsDsVersion ?? '', 10);
    const catalogVersion = Number.isInteger(major)
      ? await this.catalogVersionRepository.findOne({
          where: {
            isActive: true,
            certificationType: certificationModel,
            artifactVersion: currentRef,
            dataStandardVersion: `v${major}`,
          },
          order: { catalogVersionId: 'DESC' },
        })
      : null;
    if (!catalogVersion) {
      throw await this.catalogMissError(certificationModel, currentRef, sbEnvironment.odsDsVersion);
    }

    const where = openRunWhere(edfiTenant.id, odsId, certificationModel);
    const alreadyOpen = () =>
      new ConflictException(CERT_RUN_MESSAGES.alreadyOpen(certificationModel));
    if (await this.runRepository.findOne({ where })) throw alreadyOpen();

    let created: CertificationRun;
    try {
      // The history entry is written with the run, so a failure of either leaves neither.
      created = await this.dataSource.transaction(async (em) => {
        const runs = em.getRepository(CertificationRun);
        const run = await runs.save(
          runs.create({
            edfiTenantId: edfiTenant.id,
            odsId,
            certificationModel,
            catalogVersionId: catalogVersion.catalogVersionId,
            createdById: userId,
            teamId,
            status: CERT_RUN_STATUS.DRAFT,
          }),
        );
        await em.getRepository(CertificationRunEvent).insert({
          certificationRunId: run.certificationRunId,
          event: CERT_RUN_EVENT.CREATED,
          fromStatus: null,
          toStatus: CERT_RUN_STATUS.DRAFT,
          catalogVersionId: catalogVersion.catalogVersionId,
          userId,
          certificationRunCommentId: null,
          createdAt: new Date(),
        });
        return run;
      });
    } catch (error) {
      // Two Start Run requests can race; the unique index lets only one insert win.
      if (await this.runRepository.findOne({ where })) throw alreadyOpen();
      throw error;
    }
    return this.toDto({
      ...created,
      catalogVersion,
      ods,
      // Only what toDto reads. Not a spread of the entity (its displayName is a getter that a
      // spread drops), and not Object.assign, which would change the request's own entity.
      edfiTenant: { displayName: edfiTenant.displayName, sbEnvironment },
    });
  }

  /** The newest run of each Certification Model on a data store, whichever team started it. */
  async findLatestRuns(params: {
    edfiTenantId: number;
    odsId: number;
  }): Promise<CertificationLatestRunDto[]> {
    // One row per model, so the work doesn't grow with the data store's run history.
    const newest = await Promise.all(
      Object.values(CERT_MODEL).map((certificationModel) =>
        this.runRepository.findOne({
          where: { edfiTenantId: params.edfiTenantId, odsId: params.odsId, certificationModel },
          order: { certificationRunId: 'DESC' },
        }),
      ),
    );
    return toCertificationLatestRunDto(
      newest
        .filter((run): run is CertificationRun => run !== null)
        .map((run) => ({
          certificationModel: run.certificationModel,
          runId: run.certificationRunId,
          status: run.status,
          isOpen: isOpenRunStatus(run.status),
        })),
    );
  }

  /**
   * One run of the team. Anything the user may not see is a 404, the same as a run that
   * doesn't exist, so a run ID can't be probed.
   */
  async findTeamRun(params: FindTeamRunParams): Promise<CertificationRun> {
    const { runId, teamId, edfiTenantId, validOdsIds } = params;
    const certificationRun = await this.runRepository.findOne({
      where: {
        certificationRunId: runId,
        teamId,
        ...(edfiTenantId !== undefined && { edfiTenantId }),
      },
      relations: { catalogVersion: true, ods: true, edfiTenant: { sbEnvironment: true } },
    });
    if (!certificationRun || certificationRun.odsId === null) throw new NotFoundException();
    const ids = validOdsIds(certificationRun.edfiTenantId);
    if (ids === undefined || !checkId(certificationRun.odsId, ids)) throw new NotFoundException();
    return certificationRun;
  }

  /** Needs the relations findTeamRun loads. */
  toDto(
    certificationRun: Pick<
      CertificationRun,
      | 'certificationRunId'
      | 'edfiTenantId'
      | 'odsId'
      | 'certificationModel'
      | 'status'
      | 'catalogVersionId'
    > & {
      catalogVersion: Pick<CatalogVersion, 'dataStandardVersion'> | null;
      ods: Pick<Ods, 'displayName'> | null;
      edfiTenant: Pick<EdfiTenant, 'displayName'> & {
        sbEnvironment: Pick<SbEnvironment, 'id' | 'displayName'>;
      };
    },
  ): CertificationRunDto {
    const { edfiTenant } = certificationRun;
    return toCertificationRunDto({
      runId: certificationRun.certificationRunId,
      sbEnvironmentId: edfiTenant.sbEnvironment.id,
      edfiTenantId: certificationRun.edfiTenantId,
      odsId: certificationRun.odsId as number,
      environmentName: edfiTenant.sbEnvironment.displayName,
      tenantName: edfiTenant.displayName,
      dataStoreName: certificationRun.ods?.displayName ?? '',
      certificationModel: certificationRun.certificationModel,
      status: certificationRun.status,
      canExecuteSteps: canExecuteSteps(certificationRun.status),
      catalogVersionId: certificationRun.catalogVersionId,
      dataStandardVersion: certificationRun.catalogVersion?.dataStandardVersion ?? null,
    });
  }
}
