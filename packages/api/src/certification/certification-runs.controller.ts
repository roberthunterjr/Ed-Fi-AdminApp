import {
  AuthorizationCache,
  CERT_RUN_EVENTS_DEFAULT_LIMIT,
  CERT_RUN_EVENTS_MAX_LIMIT,
  GetSessionDataDto,
  Ids,
  PostCertificationRunDto,
} from '@edanalytics/models';
import { EdfiTenant, SbEnvironment } from '@edanalytics/models-server';
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  ReqEdfiTenant,
  ReqSbEnvironment,
  SbEnvironmentEdfiTenantInterceptor,
} from '../app/sb-environment-edfi-tenant.interceptor';
import { Authorize } from '../auth/authorization';
import { AuthCache } from '../auth/helpers/inject-auth-cache';
import { InjectFilter } from '../auth/helpers/inject-filter';
import { ReqUser } from '../auth/helpers/user.decorator';
import { checkId } from '../auth/helpers/where-ids';
import {
  CERT_READ,
  CERT_RUN,
  CERT_TENANT_PATH,
  CERT_TENANT_SUBJECT,
} from './certification-authorization';
import { CertificationRunsService } from './certification-runs.service';
import { CertificationSupportInterceptor } from './certification-support.interceptor';
import { setRetryAfterIfRecoverable } from './runtime-unavailable';

const TEAM_RUN_READ = {
  privilege: 'team.sb-environment:read',
  subject: { id: '__filtered__', teamId: 'teamId' },
} as const;

/** Starting a run on one of the team's data stores, and what the Start Run popup needs (AC-651). */
@ApiTags('Certification')
@UseInterceptors(SbEnvironmentEdfiTenantInterceptor, CertificationSupportInterceptor)
@Controller(`${CERT_TENANT_PATH}/runs`)
export class CertificationRunsController {
  constructor(private readonly runsService: CertificationRunsService) {}

  /** Starts a Draft run. 409 when the data store already has an open run of the model. */
  @Post()
  @Authorize({ privilege: CERT_RUN, subject: CERT_TENANT_SUBJECT })
  async createRun(
    @Param('teamId', new ParseIntPipe()) teamId: number,
    @ReqSbEnvironment() sbEnvironment: SbEnvironment,
    @ReqEdfiTenant() edfiTenant: EdfiTenant,
    @Body() body: PostCertificationRunDto,
    @InjectFilter(CERT_RUN) validOdsIds: Ids,
    @ReqUser() session: GetSessionDataDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!checkId(body.odsId, validOdsIds)) throw new NotFoundException();
    try {
      return await this.runsService.createRun({
        teamId,
        sbEnvironment,
        edfiTenant,
        odsId: body.odsId,
        certificationModel: body.certificationModel,
        userId: session.id,
      });
    } catch (error) {
      setRetryAfterIfRecoverable(error, res);
      throw error;
    }
  }

  /** The newest run of each Certification Model on a data store, so the popup can disable a model with an open run. */
  @Get('latest')
  @Authorize({ privilege: CERT_READ, subject: CERT_TENANT_SUBJECT })
  async getLatestRuns(
    @Param('edfiTenantId', new ParseIntPipe()) edfiTenantId: number,
    @Query('odsId', new ParseIntPipe()) odsId: number,
    @InjectFilter(CERT_READ) validOdsIds: Ids,
  ) {
    if (!checkId(odsId, validOdsIds)) throw new NotFoundException();
    return this.runsService.findLatestRuns({ edfiTenantId, odsId });
  }
}

/**
 * The team's run history, and one run by its ID alone. The Scenarios page's address only has the
 * run, so this is how the page learns the run's environment, tenant and data store.
 */
@ApiTags('Certification')
@Controller('teams/:teamId/certification/runs')
export class CertificationTeamRunsController {
  constructor(private readonly runsService: CertificationRunsService) {}

  @Get()
  @Authorize(TEAM_RUN_READ)
  async getRunHistory(
    @Param('teamId', new ParseIntPipe()) teamId: number,
    @AuthCache() authorizationCache: AuthorizationCache,
  ) {
    return this.runsService.findTeamRunHistory({
      teamId,
      validOdsIds: (edfiTenantId) => authorizationCache?.[CERT_READ]?.[edfiTenantId],
    });
  }

  /**
   * The guard can only check team membership here, because the tenant isn't in the route.
   * certification:read is then checked on the run's own tenant and data store; a run the user
   * may not see is a 404.
   */
  @Get(':runId')
  @Authorize(TEAM_RUN_READ)
  async getRun(
    @Param('teamId', new ParseIntPipe()) teamId: number,
    @Param('runId', new ParseIntPipe()) runId: number,
    @AuthCache() authorizationCache: AuthorizationCache,
  ) {
    const certificationRun = await this.findReadableRun(teamId, runId, authorizationCache);
    return this.runsService.toDto(certificationRun);
  }

  @Get(':runId/comments')
  @Authorize(TEAM_RUN_READ)
  async getComments(
    @Param('teamId', new ParseIntPipe()) teamId: number,
    @Param('runId', new ParseIntPipe()) runId: number,
    @AuthCache() authorizationCache: AuthorizationCache,
  ) {
    const certificationRun = await this.findReadableRun(teamId, runId, authorizationCache);
    return this.runsService.findRunComments(certificationRun.certificationRunId);
  }

  /** A page of the run's append-only history, newest first. */
  @Get(':runId/events')
  @Authorize(TEAM_RUN_READ)
  async getEvents(
    @Param('teamId', new ParseIntPipe()) teamId: number,
    @Param('runId', new ParseIntPipe()) runId: number,
    @Query('offset', new DefaultValuePipe(0), new ParseIntPipe()) offset: number,
    @Query('limit', new DefaultValuePipe(CERT_RUN_EVENTS_DEFAULT_LIMIT), new ParseIntPipe())
    limit: number,
    @AuthCache() authorizationCache: AuthorizationCache,
  ) {
    if (offset < 0) throw new BadRequestException('offset must be 0 or more.');
    if (limit < 1 || limit > CERT_RUN_EVENTS_MAX_LIMIT) {
      throw new BadRequestException(`limit must be between 1 and ${CERT_RUN_EVENTS_MAX_LIMIT}.`);
    }
    const certificationRun = await this.findReadableRun(teamId, runId, authorizationCache);
    return this.runsService.findRunEvents(certificationRun.certificationRunId, { offset, limit });
  }

  private findReadableRun(teamId: number, runId: number, authorizationCache: AuthorizationCache) {
    return this.runsService.findTeamRun({
      runId,
      teamId,
      validOdsIds: (edfiTenantId) => authorizationCache?.[CERT_READ]?.[edfiTenantId],
    });
  }
}
