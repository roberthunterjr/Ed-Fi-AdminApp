import 'reflect-metadata';
import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CertificationRun, CertificationRunEvent, User } from '@edanalytics/models-server';
import { In, IsNull, Not } from 'typeorm';
import { ValidationHttpException } from '../utils';
import { CertificationRunsService } from './certification-runs.service';
import { CertificationScenarioProgressService } from './certification-scenario-progress.service';
import { CERT_RUN_MESSAGES } from './certification.service';
import { ArtifactRuntimeState } from './artifact/artifact.service';
import { CatalogSyncState } from './catalog/catalog.service';
import { CERT_RUNTIME_MESSAGES, CertificationRuntimeFailedException } from './runtime-unavailable';

const sbEnvironment = { id: 1, displayName: 'Env One', odsDsVersion: '5.0.0' } as never;
const edfiTenant = { id: 10, name: 'tenant1', displayName: 'tenant1', sbEnvironmentId: 1 } as never;
const ods = { id: 5, edfiTenantId: 10, displayName: 'ods-five' };
const catalogVersion = { catalogVersionId: 3, dataStandardVersion: 'v5' };

const runCreatedAt = new Date('2026-11-24T10:00:00Z');

const storedRun = (overrides: object = {}) => ({
  certificationRunId: 7,
  teamId: 2,
  edfiTenantId: 10,
  odsId: 5,
  certificationModel: 'SIS',
  status: 'DRAFT',
  catalogVersion,
  ods,
  edfiTenant: { ...(edfiTenant as object), sbEnvironment },
  ...overrides,
});

describe('CertificationRunsService', () => {
  let runRepository: { findOne: jest.Mock; find: jest.Mock; create: jest.Mock; save: jest.Mock };
  let odsRepository: { findOneBy: jest.Mock };
  let catalogVersionRepository: { findOne: jest.Mock };
  let commentRepository: { find: jest.Mock };
  let scenarioRepository: { createQueryBuilder: jest.Mock };
  let runScenarioRepository: { createQueryBuilder: jest.Mock };
  let eventRepository: { createQueryBuilder: jest.Mock };
  let eventQuery: Record<string, jest.Mock>;
  let artifactService: { currentRef: string | undefined; runtimeState: ArtifactRuntimeState };
  let catalogService: { syncState: CatalogSyncState };
  let eventInsert: jest.Mock;
  let dataSource: { transaction: jest.Mock };
  let service: CertificationRunsService;

  const create = (overrides: object = {}) =>
    service.createRun({
      teamId: 2,
      sbEnvironment,
      edfiTenant,
      odsId: 5,
      certificationModel: 'SIS',
      userId: 42,
      ...overrides,
    });

  beforeEach(() => {
    runRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({
        certificationRunId: 7,
        createdAt: runCreatedAt,
        ...value,
      })),
    };
    eventInsert = jest.fn().mockResolvedValue({});
    // The transaction's manager hands out the same run repository mock plus the event insert.
    const em = {
      getRepository: (entity: unknown) =>
        entity === CertificationRun
          ? runRepository
          : entity === CertificationRunEvent
            ? { insert: eventInsert }
            : undefined,
    };
    dataSource = { transaction: jest.fn(async (work) => work(em)) };
    odsRepository = { findOneBy: jest.fn().mockResolvedValue(ods) };
    catalogVersionRepository = { findOne: jest.fn().mockResolvedValue(catalogVersion) };
    commentRepository = { find: jest.fn() };
    scenarioRepository = { createQueryBuilder: jest.fn() };
    runScenarioRepository = { createQueryBuilder: jest.fn() };
    eventQuery = {};
    for (const name of ['leftJoinAndMapOne', 'where', 'orderBy', 'offset', 'limit']) {
      eventQuery[name] = jest.fn().mockReturnValue(eventQuery);
    }
    eventQuery.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
    eventRepository = { createQueryBuilder: jest.fn().mockReturnValue(eventQuery) };
    artifactService = { currentRef: 'v2.1.0', runtimeState: 'ready' };
    catalogService = { syncState: 'synced' };
    service = new CertificationRunsService(
      artifactService as never,
      catalogService as never,
      runRepository as never,
      odsRepository as never,
      catalogVersionRepository as never,
      commentRepository as never,
      new CertificationScenarioProgressService(
        scenarioRepository as never,
        runScenarioRepository as never,
      ),
      eventRepository as never,
      dataSource as never,
    );
  });

  describe('findTeamRunHistory', () => {
    const allowAll = () => new Set([5, 6]) as never;
    const rawBuilder = (rows: object[]) => {
      const builder: Record<string, jest.Mock> = {};
      for (const method of ['innerJoin', 'select', 'addSelect', 'where', 'groupBy']) {
        builder[method] = jest.fn().mockReturnValue(builder);
      }
      builder.getRawMany = jest.fn().mockResolvedValue(rows);
      return builder;
    };
    const historyRun = (overrides: object = {}) =>
      storedRun({
        createdAt: new Date('2026-09-07T13:00:00.000Z'),
        catalogVersionId: 3,
        ...overrides,
      });
    const withCounts = (totals: object[], completed: object[]) => {
      scenarioRepository.createQueryBuilder.mockReturnValue(rawBuilder(totals));
      runScenarioRepository.createQueryBuilder.mockReturnValue(rawBuilder(completed));
    };

    it('reads the team runs that have a data store, newest started first (ties by ID)', async () => {
      withCounts([], []);
      await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(runRepository.find).toHaveBeenCalledWith({
        where: { teamId: 2, odsId: Not(IsNull()) },
        relations: { ods: true, edfiTenant: { sbEnvironment: true } },
        order: { createdAt: 'DESC', certificationRunId: 'DESC' },
      });
    });

    it('keeps the order the database gave and maps each run to a row', async () => {
      runRepository.find.mockResolvedValue([
        historyRun({ certificationRunId: 9 }),
        historyRun({ certificationRunId: 3 }),
      ]);
      withCounts([], []);
      const rows = await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(rows.map((row) => row.runId)).toEqual([9, 3]);
      expect(rows[0]).toEqual({
        runId: 9,
        edfiTenantId: 10,
        odsId: 5,
        environmentName: 'Env One',
        tenantName: 'tenant1',
        dataStoreName: 'ods-five',
        certificationModel: 'SIS',
        status: 'DRAFT',
        createdAt: '2026-09-07T13:00:00.000Z',
        completedScenarios: 0,
        totalScenarios: 0,
      });
    });

    it('leaves out runs on data stores the user may not read', async () => {
      runRepository.find.mockResolvedValue([
        historyRun({ certificationRunId: 9, odsId: 5 }),
        historyRun({ certificationRunId: 8, odsId: 99 }),
        historyRun({ certificationRunId: 7, odsId: 5, edfiTenantId: 11 }),
      ]);
      withCounts([], []);
      const rows = await service.findTeamRunHistory({
        teamId: 2,
        validOdsIds: (edfiTenantId) => (edfiTenantId === 10 ? (new Set([5]) as never) : undefined),
      });
      expect(rows.map((row) => row.runId)).toEqual([9]);
    });

    it('returns [] without counting when no run is readable', async () => {
      runRepository.find.mockResolvedValue([historyRun()]);
      await expect(
        service.findTeamRunHistory({ teamId: 2, validOdsIds: () => undefined }),
      ).resolves.toEqual([]);
      expect(scenarioRepository.createQueryBuilder).not.toHaveBeenCalled();
      expect(runScenarioRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    const catalogScenario = (
      scenarioId: number,
      pathGroup: string | null = null,
      catalogVersionId = 3,
    ) => ({ catalogVersionId, scenarioId, pathGroup });
    const completedRows = (runId: number, ...scenarioIds: number[]) =>
      scenarioIds.map((scenarioId) => ({ runId, scenarioId }));

    it('counts each scenario of a SIS-shaped catalog as its own unit, coercing pgsql string IDs', async () => {
      runRepository.find.mockResolvedValue([historyRun({ certificationRunId: 9 })]);
      withCounts(
        [1, 2, 3].map((id) => ({ catalogVersionId: '3', scenarioId: String(id), pathGroup: null })),
        [
          { runId: '9', scenarioId: '1' },
          { runId: '9', scenarioId: '2' },
        ],
      );
      const [row] = await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(row).toMatchObject({ completedScenarios: 2, totalScenarios: 3 });
    });

    it('counts a path group of an MTSS-shaped catalog as one unit', async () => {
      runRepository.find.mockResolvedValue([
        historyRun({ certificationRunId: 9 }),
        historyRun({ certificationRunId: 8 }),
      ]);
      withCounts(
        [
          catalogScenario(1),
          catalogScenario(2),
          catalogScenario(3),
          catalogScenario(4),
          catalogScenario(5, 'staff-delivery'),
          catalogScenario(6, 'staff-delivery'),
          catalogScenario(7),
        ],
        [...completedRows(9, 1, 5, 6), ...completedRows(8, 6)],
      );
      const rows = await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(rows.map((row) => [row.runId, row.completedScenarios, row.totalScenarios])).toEqual([
        [9, 2, 6],
        [8, 1, 6],
      ]);
    });

    it("counts each run against its own catalog's scenarios", async () => {
      runRepository.find.mockResolvedValue([
        historyRun({ certificationRunId: 9, catalogVersionId: 3 }),
        historyRun({ certificationRunId: 8, catalogVersionId: 4 }),
      ]);
      withCounts(
        [catalogScenario(1), catalogScenario(2), catalogScenario(10, null, 4)],
        [...completedRows(9, 1, 10), ...completedRows(8, 10)],
      );
      const rows = await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(rows.map((row) => [row.runId, row.completedScenarios, row.totalScenarios])).toEqual([
        [9, 1, 2],
        [8, 1, 1],
      ]);
    });

    it('only reads enabled scenarios in enabled domains, and completed rows of the team, not by an ID list', async () => {
      runRepository.find.mockResolvedValue([historyRun()]);
      const scenarios = rawBuilder([]);
      const completed = rawBuilder([]);
      scenarioRepository.createQueryBuilder.mockReturnValue(scenarios);
      runScenarioRepository.createQueryBuilder.mockReturnValue(completed);
      await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      const scenariosWhere = scenarios.where.mock.calls[0][0] as string;
      expect(scenariosWhere).toContain('scenario.isEnabled = :enabled');
      expect(scenariosWhere).toContain('domain.isEnabled = :enabled');
      const completedWhere = completed.where.mock.calls[0][0] as string;
      const parameters = completed.where.mock.calls[0][1] as Record<string, unknown>;
      expect(completedWhere).toContain('run.teamId = :teamId');
      expect(completedWhere).toContain('runScenario.status = :status');
      expect(parameters).toMatchObject({ teamId: 2, status: 'completed' });
      expect(parameters).not.toHaveProperty('runIds');
    });

    it('reports 0 / 0 for a run without a catalog version', async () => {
      runRepository.find.mockResolvedValue([historyRun({ catalogVersionId: null })]);
      withCounts([], []);
      const [row] = await service.findTeamRunHistory({ teamId: 2, validOdsIds: allowAll });
      expect(row).toMatchObject({ completedScenarios: 0, totalScenarios: 0 });
    });
  });

  describe('findRunComments', () => {
    it('reads only reviewer comments with text, joined to the author, newest first with a stable tie-break', async () => {
      commentRepository.find.mockResolvedValue([]);
      await service.findRunComments(7);
      expect(commentRepository.find).toHaveBeenCalledWith({
        where: {
          certificationRunId: 7,
          text: Not(IsNull()),
          decision: In(['APPROVED', 'REJECTED', 'CHANGES_REQUESTED']),
        },
        relations: { author: true },
        order: { createdAt: 'DESC', certificationRunCommentId: 'DESC' },
      });
    });

    it('maps each comment, resolving the reviewer name at read time', async () => {
      const createdAt = new Date('2026-11-19T15:00:00Z');
      commentRepository.find.mockResolvedValue([
        {
          certificationRunCommentId: 3,
          createdAt,
          decision: 'REJECTED',
          text: 'Missing grades',
          author: { displayName: 'Ana Ruiz' },
        },
        {
          certificationRunCommentId: 1,
          createdAt,
          decision: 'CHANGES_REQUESTED',
          text: 'Fix X',
          author: { displayName: 'jdoe' },
        },
      ]);
      await expect(service.findRunComments(7)).resolves.toEqual([
        {
          commentId: 3,
          createdAt: createdAt.toISOString(),
          reviewerName: 'Ana Ruiz',
          decision: 'REJECTED',
          text: 'Missing grades',
        },
        {
          commentId: 1,
          createdAt: createdAt.toISOString(),
          reviewerName: 'jdoe',
          decision: 'CHANGES_REQUESTED',
          text: 'Fix X',
        },
      ]);
    });

    it('names a deleted reviewer "Former reviewer"', async () => {
      commentRepository.find.mockResolvedValue([
        {
          certificationRunCommentId: 2,
          createdAt: new Date(),
          decision: 'APPROVED',
          text: 'Nice',
          author: null,
        },
      ]);
      const [comment] = await service.findRunComments(7);
      expect(comment.reviewerName).toBe('Former reviewer');
    });

    it('returns an empty list when the run has no comments with text', async () => {
      commentRepository.find.mockResolvedValue([]);
      await expect(service.findRunComments(7)).resolves.toEqual([]);
    });
  });

  describe('createRun', () => {
    it('creates a Draft run for the team, user, data store and current catalog', async () => {
      const dto = await create();

      expect(runRepository.save).toHaveBeenCalledWith({
        edfiTenantId: 10,
        odsId: 5,
        certificationModel: 'SIS',
        catalogVersionId: 3,
        createdById: 42,
        teamId: 2,
        status: 'DRAFT',
      });
      expect(dto).toEqual({
        runId: 7,
        sbEnvironmentId: 1,
        edfiTenantId: 10,
        odsId: 5,
        environmentName: 'Env One',
        tenantName: 'tenant1',
        dataStoreName: 'ods-five',
        certificationModel: 'SIS',
        status: 'DRAFT',
        canExecuteSteps: true,
        catalogVersionId: 3,
        dataStandardVersion: 'v5',
      });
    });

    it('looks for the data store inside the tenant and for the loaded, active catalog of the environment’s data standard', async () => {
      await create();

      expect(odsRepository.findOneBy).toHaveBeenCalledWith({ id: 5, edfiTenantId: 10 });
      expect(catalogVersionRepository.findOne).toHaveBeenCalledWith({
        where: {
          isActive: true,
          certificationType: 'SIS',
          artifactVersion: 'v2.1.0',
          dataStandardVersion: 'v5',
        },
        order: { catalogVersionId: 'DESC' },
      });
    });

    it('refuses an environment whose data standard has no catalog, even when another is loaded', async () => {
      // Nothing for v6, but a v5 catalog is loaded.
      catalogVersionRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(catalogVersion);

      const result = create({
        sbEnvironment: { ...(sbEnvironment as object), odsDsVersion: '6.1.0' },
      });

      await expect(result).rejects.toThrow(ValidationHttpException);
      expect(catalogVersionRepository.findOne.mock.calls[0][0].where.dataStandardVersion).toBe(
        'v6',
      );
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('picks the MTSS catalog for an MTSS run', async () => {
      const mtssCatalog = { catalogVersionId: 9, dataStandardVersion: 'v5' };
      catalogVersionRepository.findOne.mockResolvedValue(mtssCatalog);

      await create({ certificationModel: 'MTSS' });

      expect(catalogVersionRepository.findOne.mock.calls[0][0].where.certificationType).toBe(
        'MTSS',
      );
      expect(runRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ certificationModel: 'MTSS', catalogVersionId: 9 }),
      );
    });

    it('refuses MTSS on a v4 environment as an unsupported data standard', async () => {
      // Only MTSS v5 is loaded, so v4 finds nothing but the loaded check still finds MTSS.
      catalogVersionRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ catalogVersionId: 9, dataStandardVersion: 'v5' });

      const result = create({
        certificationModel: 'MTSS',
        sbEnvironment: { ...(sbEnvironment as object), odsDsVersion: '4.0.0' },
      });

      await expect(result).rejects.toThrow(ValidationHttpException);
      expect(catalogVersionRepository.findOne.mock.calls[0][0].where).toMatchObject({
        certificationType: 'MTSS',
        dataStandardVersion: 'v4',
      });
      expect(catalogVersionRepository.findOne.mock.calls[1][0].where.certificationType).toBe(
        'MTSS',
      );
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('refuses MTSS as unsupported when only SIS catalogs are loaded', async () => {
      catalogVersionRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ catalogVersionId: 3, certificationType: 'SIS' });

      const result = create({ certificationModel: 'MTSS' });

      await expect(result).rejects.toThrow(ValidationHttpException);
      await expect(result).rejects.toMatchObject({
        response: {
          data: {
            errors: { certificationModel: { message: CERT_RUN_MESSAGES.unsupportedModel } },
          },
        },
      });
      expect(catalogVersionRepository.findOne.mock.calls[2][0].where).toEqual({
        isActive: true,
        artifactVersion: 'v2.1.0',
      });
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers 503 for MTSS when no catalog at all is loaded', async () => {
      catalogVersionRepository.findOne.mockResolvedValue(null);

      await expect(create({ certificationModel: 'MTSS' })).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('refuses a second open run of the same model on the data store', async () => {
      runRepository.findOne.mockResolvedValue(storedRun());

      await expect(create()).rejects.toThrow(ConflictException);
      await expect(create()).rejects.toThrow('A SIS run is already open for this data store.');
      expect(runRepository.findOne).toHaveBeenCalledWith({
        where: {
          edfiTenantId: 10,
          odsId: 5,
          certificationModel: 'SIS',
          status: Not(In(['APPROVED', 'REJECTED', 'WITHDRAWN'])),
        },
      });
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers the same 409 when another request wins the insert', async () => {
      runRepository.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(storedRun());
      runRepository.save.mockRejectedValue(new Error('duplicate key'));

      await expect(create()).rejects.toThrow(CERT_RUN_MESSAGES.alreadyOpen('SIS'));
    });

    it('rethrows an insert failure that is not a duplicate open run', async () => {
      runRepository.save.mockRejectedValue(new Error('connection lost'));

      await expect(create()).rejects.toThrow('connection lost');
      expect(eventInsert).not.toHaveBeenCalled();
    });

    it('records a CREATED event with the starter in the same transaction', async () => {
      await create();

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(eventInsert).toHaveBeenCalledWith({
        certificationRunId: 7,
        event: 'CREATED',
        fromStatus: null,
        toStatus: 'DRAFT',
        catalogVersionId: 3,
        userId: 42,
        certificationRunCommentId: null,
        createdAt: expect.any(Date),
      });
      const [row] = eventInsert.mock.calls[0];
      expect(row.createdAt).not.toBe(runCreatedAt);
    });

    it('a lost Start Run race leaves no event and answers already open', async () => {
      runRepository.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(storedRun());
      runRepository.save.mockRejectedValue(new Error('duplicate key'));

      await expect(create()).rejects.toThrow(ConflictException);
      expect(eventInsert).not.toHaveBeenCalled();
    });

    it('a failed event insert fails the start', async () => {
      eventInsert.mockRejectedValue(new Error('event failed'));

      await expect(create()).rejects.toThrow('event failed');
    });

    it('refuses a data store that is not in the tenant', async () => {
      odsRepository.findOneBy.mockResolvedValue(null);

      await expect(create()).rejects.toThrow(NotFoundException);
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('refuses a Certification Model that is not available yet', async () => {
      await expect(create({ certificationModel: 'ASSESSMENTS' })).rejects.toThrow(
        ValidationHttpException,
      );
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers the loading 503 and creates nothing while the catalog of a ready runtime is syncing', async () => {
      catalogVersionRepository.findOne.mockResolvedValue(null);
      catalogService.syncState = 'syncing';

      const result = create();
      await expect(result).rejects.toThrow(ServiceUnavailableException);
      await expect(result).rejects.not.toBeInstanceOf(CertificationRuntimeFailedException);
      await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeLoading);
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it.each(['failed', 'synced'] as const)(
      'answers the catalog-failed 503 and creates nothing when the catalog sync %s without a catalog',
      async (syncState) => {
        catalogVersionRepository.findOne.mockResolvedValue(null);
        catalogService.syncState = syncState;

        const result = create();
        await expect(result).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
        await expect(result).rejects.toThrow(CERT_RUNTIME_MESSAGES.catalogFailed);
        expect(runRepository.save).not.toHaveBeenCalled();
      },
    );

    it('answers the failed 503 and creates nothing when no catalog is loaded and the runtime failed', async () => {
      catalogVersionRepository.findOne.mockResolvedValue(null);
      artifactService.runtimeState = 'failed';

      await expect(create()).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers the failed 503 and creates nothing when the runtime failed, even with a catalog loaded', async () => {
      artifactService.runtimeState = 'failed';

      const result = create();
      await expect(result).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
      await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeFailed);
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers the loading 503 and creates nothing while the runtime loads, even with a catalog loaded', async () => {
      artifactService.runtimeState = 'loading';

      const result = create();
      await expect(result).rejects.toThrow(ServiceUnavailableException);
      await expect(result).rejects.not.toBeInstanceOf(CertificationRuntimeFailedException);
      await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeLoading);
      expect(runRepository.save).not.toHaveBeenCalled();
    });

    it('answers the failed 503 and creates nothing when no artifact ref is configured', async () => {
      artifactService.currentRef = undefined;

      const result = create();
      await expect(result).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
      await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeFailed);
      expect(runRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('findLatestRuns', () => {
    it('returns the newest run of each model, and whether it is open', async () => {
      const newest: Record<string, object> = {
        SIS: { certificationRunId: 9, certificationModel: 'SIS', status: 'REJECTED' },
        MTSS: { certificationRunId: 8, certificationModel: 'MTSS', status: 'IN_REVIEW' },
      };
      // One lookup per model; ASSESSMENTS has no run.
      runRepository.findOne.mockImplementation(
        async ({ where }) => newest[where.certificationModel] ?? null,
      );

      expect(await service.findLatestRuns({ edfiTenantId: 10, odsId: 5 })).toEqual([
        { certificationModel: 'SIS', runId: 9, status: 'REJECTED', isOpen: false },
        { certificationModel: 'MTSS', runId: 8, status: 'IN_REVIEW', isOpen: true },
      ]);
      expect(runRepository.findOne).toHaveBeenCalledTimes(3);
      expect(runRepository.findOne).toHaveBeenCalledWith({
        where: { edfiTenantId: 10, odsId: 5, certificationModel: 'SIS' },
        order: { certificationRunId: 'DESC' },
      });
      expect(runRepository.find).not.toHaveBeenCalled();
    });
  });

  describe('findTeamRun', () => {
    const find = (overrides: { edfiTenantId?: number; validOdsIds?: unknown } = {}) =>
      service.findTeamRun({
        runId: 7,
        teamId: 2,
        ...overrides,
        // Only tenant 10's data stores are covered, as the auth cache would say.
        validOdsIds: (edfiTenantId) =>
          edfiTenantId === 10
            ? (('validOdsIds' in overrides ? overrides.validOdsIds : new Set([5])) as never)
            : undefined,
      });

    it("returns the team's run with what the pages need", async () => {
      runRepository.findOne.mockResolvedValue(storedRun());

      expect(await find({ edfiTenantId: 10 })).toMatchObject({ certificationRunId: 7 });
      expect(runRepository.findOne).toHaveBeenCalledWith({
        where: { certificationRunId: 7, teamId: 2, edfiTenantId: 10 },
        relations: { catalogVersion: true, ods: true, edfiTenant: { sbEnvironment: true } },
      });
    });

    it('does not filter by tenant when none is given', async () => {
      runRepository.findOne.mockResolvedValue(storedRun());

      await find();

      expect(runRepository.findOne.mock.calls[0][0].where).toEqual({
        certificationRunId: 7,
        teamId: 2,
      });
    });

    it('allows any data store when the privilege covers them all', async () => {
      runRepository.findOne.mockResolvedValue(storedRun());

      await expect(find({ validOdsIds: true })).resolves.toBeDefined();
    });

    it.each([
      ['the run is not found for the team and tenant', null, new Set([5])],
      ['the data store is outside the privilege', storedRun(), new Set([6])],
      ['the user has no privilege on the tenant', storedRun(), undefined],
      ['the run has no data store', storedRun({ odsId: null }), true],
    ])('answers 404 when %s', async (_name, row, validOdsIds) => {
      runRepository.findOne.mockResolvedValue(row);

      await expect(find({ validOdsIds })).rejects.toThrow(NotFoundException);
    });
  });

  describe('findRunEvents', () => {
    const at = new Date('2026-11-24T10:00:00Z');
    const stored = (overrides: object = {}) => ({
      certificationRunEventId: 1,
      certificationRunId: 7,
      event: 'CREATED',
      fromStatus: null,
      toStatus: 'DRAFT',
      userId: null,
      user: null,
      comment: null,
      createdAt: at,
      ...overrides,
    });
    const read = async (rows: object[], total = rows.length) => {
      eventQuery.getManyAndCount.mockResolvedValue([rows, total]);
      return service.findRunEvents(7, { offset: 0, limit: 50 });
    };

    it("queries the run's events newest first, joined to user and comment, paged", async () => {
      await service.findRunEvents(7, { offset: 100, limit: 25 });

      expect(eventRepository.createQueryBuilder).toHaveBeenCalledWith('event');
      expect(eventQuery.leftJoinAndMapOne).toHaveBeenCalledWith(
        'event.user',
        User,
        'user',
        'user.id = event.userId',
      );
      expect(eventQuery.leftJoinAndMapOne).toHaveBeenCalledWith(
        'event.comment',
        'event.comment',
        'comment',
      );
      expect(eventQuery.where).toHaveBeenCalledWith('event.certificationRunId = :runId', {
        runId: 7,
      });
      expect(eventQuery.orderBy).toHaveBeenCalledTimes(1);
      expect(eventQuery.orderBy).toHaveBeenCalledWith('event.certificationRunEventId', 'DESC');
      expect(eventQuery.offset).toHaveBeenCalledWith(100);
      expect(eventQuery.limit).toHaveBeenCalledWith(25);
    });

    it('returns entries in the order the query gives, with the total', async () => {
      const page = await read(
        [
          stored(),
          stored({
            certificationRunEventId: 2,
            event: 'SUBMITTED',
            fromStatus: 'DRAFT',
            toStatus: 'READY_FOR_REVIEW',
          }),
        ],
        9,
      );
      expect(page.total).toBe(9);
      expect(page.items.map((item) => item.eventId)).toEqual([1, 2]);
      expect(page.items[1]).toMatchObject({
        event: 'SUBMITTED',
        fromStatus: 'DRAFT',
        toStatus: 'READY_FOR_REVIEW',
        createdAt: at.toISOString(),
      });
    });

    it('names the user', async () => {
      const page = await read([stored({ userId: 11, user: { displayName: 'Vera Vendor' } })]);
      expect(page.items[0].actorName).toBe('Vera Vendor');
    });

    it('shows System for a null user', async () => {
      const page = await read([stored({ userId: null })]);
      expect(page.items[0].actorName).toBe('System');
    });

    it('shows Former user when the user no longer exists', async () => {
      const page = await read([stored({ userId: 11, user: null })]);
      expect(page.items[0].actorName).toBe('Former user');
    });

    it('returns the comment text, or null when the comment has none or there is no comment', async () => {
      const page = await read([
        stored({ certificationRunEventId: 1, comment: { text: 'Fix step 3' } }),
        stored({ certificationRunEventId: 2, comment: { text: null } }),
        stored({ certificationRunEventId: 3, comment: null }),
      ]);
      expect(page.items.map((item) => item.comment)).toEqual(['Fix step 3', null, null]);
    });

    it("shows a withdrawal's reason as the entry's comment", async () => {
      const page = await read([
        stored({
          event: 'WITHDRAWN',
          fromStatus: 'DRAFT',
          toStatus: 'WITHDRAWN',
          comment: { text: 'x' },
        }),
      ]);
      expect(page.items[0]).toMatchObject({ event: 'WITHDRAWN', comment: 'x' });
    });
  });
});
