import 'reflect-metadata';
import fs from 'fs';
import * as path from 'path';
import {
  ConflictException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CertificationRun,
  CertificationRunComment,
  CertificationRunEvent,
  CertificationRunScenario,
  ScenarioCatalog,
  ScenarioStep,
  ScenarioStepError,
  StepCatalog,
} from '@edanalytics/models-server';
import { CERT_NOT_ALL_SCENARIOS_COMPLETED, certStepNeedsMessage } from '@edanalytics/models';
import {
  CERT_RUN_MESSAGES,
  CertificationService,
  positiveNumber,
  transitionRun,
} from './certification.service';
import { In } from 'typeorm';
import { ArtifactRuntimeState } from './artifact/artifact.service';
import { CertificationRuntimeFailedException } from './runtime-unavailable';
import { runBrunoCli } from './runner/bruno-cli';
import { readBrunoReport, INCOMPLETE_RUN_MESSAGE } from './runner/bruno-report';
import { createRunWorkspace, readStepInputNames } from './runner/run-workspace';

jest.mock('./runner/bruno-cli', () => ({
  ...jest.requireActual('./runner/bruno-cli'),
  runBrunoCli: jest.fn(),
}));
jest.mock('./runner/run-workspace', () => ({
  ...jest.requireActual('./runner/run-workspace'),
  createRunWorkspace: jest.fn(),
  readStepInputNames: jest.fn(),
}));
jest.mock('./runner/bruno-report', () => ({
  ...jest.requireActual('./runner/bruno-report'),
  readBrunoReport: jest.fn(),
}));

const fixture = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, 'runner', '__fixtures__', `${name}.json`), 'utf8'),
  );

const TOKEN = 'secret-token-value';
const STEP_PATH = 'v5/Student/Students/01 - 1st Student is valid.bru';
const sbEnvironment = { id: 1 } as never;
const edfiTenant = { id: 10, name: 'tenant1' } as never;

const makeStep = () => ({
  stepId: 101,
  scenarioId: 20,
  fileName: '01 - 1st Student is valid.bru',
  isEnabled: true,
  scenario: {
    scenarioId: 20,
    name: 'Students',
    isEnabled: true,
    domain: {
      name: 'Student',
      isEnabled: true,
      catalogVersionId: 3,
      catalogVersion: {
        catalogVersionId: 3,
        certificationType: 'SIS',
        isActive: true,
        dataStandardVersion: 'v5',
        artifactVersion: 'v2.1.0',
      },
    },
  },
});

/** The run the controller loaded for the team; runStep never looks one up or creates one. */
const makeRun = (overrides: object = {}) =>
  ({
    certificationRunId: 7,
    edfiTenantId: 10,
    odsId: 5,
    status: 'DRAFT',
    certificationModel: 'SIS',
    catalogVersionId: 3,
    catalogVersion: {
      catalogVersionId: 3,
      certificationType: 'SIS',
      isActive: true,
      dataStandardVersion: 'v5',
      artifactVersion: 'v2.1.0',
    },
    ...overrides,
  }) as never;

describe('CertificationService.runStep', () => {
  let stepRepository: { findOne: jest.Mock; find: jest.Mock };
  let runRepository: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };
  let runScenarioRepository: { findOne: jest.Mock; find: jest.Mock };
  let scenarioRepository: { find: jest.Mock };
  let stepRunRepository: { find: jest.Mock };
  let em: Record<string, Record<string, jest.Mock>>;
  let dataSource: { transaction: jest.Mock };
  let artifactService: {
    runtimeState: ArtifactRuntimeState;
    currentRef: string;
    collectionRoot: jest.Mock;
    brunoCliPath: string;
  };
  let targetService: { resolve: jest.Mock };
  let service: CertificationService;
  let dispose: jest.Mock;
  let cliExists: boolean;

  const run = (overrides: Partial<Parameters<CertificationService['runStep']>[0]> = {}) =>
    service.runStep({
      sbEnvironment,
      edfiTenant,
      certificationRun: makeRun(),
      stepId: 101,
      token: TOKEN,
      inputs: { studentUniqueId: 'S1' },
      ...overrides,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    // Only the fake CLI path is faked; every other path keeps its real answer.
    cliExists = true;
    const realExistsSync = fs.existsSync.bind(fs);
    jest
      .spyOn(fs, 'existsSync')
      .mockImplementation((target) =>
        target === '/sis/bru.js' ? cliExists : realExistsSync(target),
      );
    stepRepository = {
      findOne: jest.fn().mockResolvedValue(makeStep()),
      find: jest.fn().mockResolvedValue([]),
    };
    runRepository = {
      findOne: jest.fn().mockResolvedValue({ certificationRunId: 7, status: 'DRAFT' }),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ certificationRunId: 7, ...value })),
    };
    runScenarioRepository = {
      findOne: jest.fn().mockResolvedValue({ capturedVars: { firstStudentUniqueId: 'old' } }),
      find: jest.fn().mockResolvedValue([]),
    };
    scenarioRepository = { find: jest.fn().mockResolvedValue([]) };
    stepRunRepository = { find: jest.fn().mockResolvedValue([]) };
    // Keyed by entity class name, matching em.getRepository(Entity) in the service.
    em = {
      [ScenarioStep.name]: {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((value) => value),
        save: jest.fn(async (value) => ({ stepRunId: 55, ...value })),
        find: jest.fn().mockResolvedValue([{ stepId: 101, status: 'success' }]),
      },
      [ScenarioStepError.name]: { delete: jest.fn(), save: jest.fn() },
      [CertificationRunScenario.name]: {
        findOne: jest.fn().mockResolvedValue({
          certificationRunId: 7,
          scenarioId: 20,
          capturedVars: { firstStudentUniqueId: 'old' },
        }),
        create: jest.fn((value) => value),
        save: jest.fn(),
        find: jest.fn().mockResolvedValue([]),
      },
      [ScenarioCatalog.name]: {
        find: jest.fn().mockResolvedValue([]),
        findOneOrFail: jest.fn(async ({ where }) => ({
          scenarioId: where.scenarioId,
          isOptional: false,
        })),
      },
      [CertificationRun.name]: { update: jest.fn().mockResolvedValue({ affected: 1 }) },
      [StepCatalog.name]: {
        find: jest
          .fn()
          .mockResolvedValue([
            { stepId: 101, isOptional: false, pathGroup: null, pathChoice: null },
          ]),
      },
    };
    dataSource = {
      transaction: jest.fn(async (work) =>
        work({ getRepository: (entity: { name: string }) => em[entity.name] }),
      ),
    };
    artifactService = {
      runtimeState: 'ready',
      currentRef: 'v2.1.0',
      collectionRoot: jest.fn((model: string) => (model === 'MTSS' ? '/mtss' : '/sis')),
      brunoCliPath: '/sis/bru.js',
    };
    targetService = {
      resolve: jest.fn().mockResolvedValue({
        oauthUrl: 'https://h/tenant1/oauth/token',
        resourceBaseUrl: 'https://h/tenant1/data/v3',
      }),
    };
    dispose = jest.fn().mockResolvedValue(undefined);
    (createRunWorkspace as jest.Mock).mockResolvedValue({
      dir: '/tmp/cert-run-x',
      stepPath: STEP_PATH,
      reportPath: '/tmp/cert-run-x/report.json',
      dispose,
    });
    (readStepInputNames as jest.Mock).mockResolvedValue(['studentUniqueId']);
    (runBrunoCli as jest.Mock).mockResolvedValue({ exitCode: 0, timedOut: false, stderrTail: '' });
    (readBrunoReport as jest.Mock).mockResolvedValue(fixture('step-passed'));

    service = new CertificationService(
      artifactService as never,
      targetService as never,
      stepRepository as never,
      runRepository as never,
      runScenarioRepository as never,
      dataSource as never,
      scenarioRepository as never,
      stepRunRepository as never,
    );
  });

  it('runs the step and saves a passing result with the captured values', async () => {
    const result = await run();

    expect(result).toEqual({
      stepId: 101,
      status: 'success',
      ranAt: expect.any(String),
      scenarioStatus: 'completed',
      responseStatus: 200,
      errors: [],
    });
    expect(createRunWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionRoot: '/sis',
        stepSegments: ['v5', 'Student', 'Students', '01 - 1st Student is valid.bru'],
        inputs: { studentUniqueId: 'S1' },
        resourceBaseUrl: 'https://h/tenant1/data/v3',
        oauthUrl: 'https://h/tenant1/oauth/token',
        restoredVars: { firstStudentUniqueId: 'old' },
      }),
    );
    expect(runBrunoCli).toHaveBeenCalledWith(
      expect.objectContaining({
        cliPath: '/sis/bru.js',
        cwd: '/tmp/cert-run-x',
        token: TOKEN,
        timeoutMs: 45000,
      }),
    );
    // config.mock sets SSL_VERIFICATION=false, so Bruno mirrors it with --insecure.
    expect((runBrunoCli as jest.Mock).mock.calls[0][0].args).toContain('--insecure');
    expect(em.CertificationRun.update).toHaveBeenCalledWith(
      { certificationRunId: 7, status: In(['DRAFT', 'CHANGES_REQUESTED']) },
      { updatedAt: expect.any(Date) },
    );
    expect(em.CertificationRun.update.mock.invocationCallOrder[0]).toBeLessThan(
      em.ScenarioStep.findOne.mock.invocationCallOrder[0],
    );
    expect(em.ScenarioStep.save).toHaveBeenCalledWith(
      expect.objectContaining({
        certificationRunId: 7,
        stepId: 101,
        status: 'success',
        inputs: { studentUniqueId: 'S1' },
        responseStatus: 200,
        responseSnapshot: expect.objectContaining({ state: 'body' }),
      }),
    );
    expect(em.ScenarioStepError.delete).toHaveBeenCalledWith({ stepRunId: 55 });
    expect(em.ScenarioStepError.save).not.toHaveBeenCalled();
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        capturedVars: {
          firstStudentUniqueId: 'abc123',
          firstStudentId: 'S1',
          firstStudentBirthDate: '2010-01-01',
          firstStudentBirthCity: 'Austin',
        },
      }),
    );
    expect(dispose).toHaveBeenCalled();
  });

  it.each([
    'READY_FOR_REVIEW',
    'IN_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'APPROVED',
    'REJECTED',
  ])(
    'does not save evidence if the run changes to %s while Bruno is executing',
    async (nextStatus) => {
      let currentStatus = 'DRAFT';
      (runBrunoCli as jest.Mock).mockImplementation(async () => {
        currentStatus = nextStatus;
        return { exitCode: 0, timedOut: false, stderrTail: '' };
      });
      em.CertificationRun.update.mockImplementation(async () => ({
        affected: ['DRAFT', 'CHANGES_REQUESTED'].includes(currentStatus) ? 1 : 0,
      }));

      await expect(run()).rejects.toMatchObject({
        status: 409,
        message: CERT_RUN_MESSAGES.runLocked,
      });

      expect(runBrunoCli).toHaveBeenCalledTimes(1);
      expect(em.CertificationRun.update).toHaveBeenCalledWith(
        { certificationRunId: 7, status: In(['DRAFT', 'CHANGES_REQUESTED']) },
        { updatedAt: expect.any(Date) },
      );
      expect(em.ScenarioStep.findOne).not.toHaveBeenCalled();
      expect(em.ScenarioStep.save).not.toHaveBeenCalled();
      expect(em.ScenarioStepError.delete).not.toHaveBeenCalled();
      expect(em.CertificationRunScenario.save).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalled();
    },
  );

  it('saves a SIS step without reading path scenarios or other run scenarios', async () => {
    await run();

    expect(em.ScenarioCatalog.find).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { scenarioId: true, pathGroup: true, pathChoice: true, isOptional: true },
      }),
    );
    expect(em.CertificationRunScenario.find).not.toHaveBeenCalled();
  });

  it('completes a SIS scenario whose only failed run is of a step disabled since', async () => {
    em.ScenarioStep.find.mockResolvedValue([
      { stepId: 101, status: 'success' },
      { stepId: 102, status: 'failed' },
    ]);

    await expect(run()).resolves.toMatchObject({ scenarioStatus: 'completed' });

    expect(em.StepCatalog.find).toHaveBeenCalledWith({
      where: { scenarioId: 20, isEnabled: true },
      select: { stepId: true, isOptional: true, pathGroup: true, pathChoice: true },
    });
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
    );
  });

  it('saves a completed scenario when the only failed step is optional', async () => {
    em.StepCatalog.find.mockResolvedValue([
      { stepId: 101, isOptional: false, pathGroup: null, pathChoice: null },
      { stepId: 102, isOptional: true, pathGroup: null, pathChoice: null },
    ]);
    em.ScenarioStep.find.mockResolvedValue([
      { stepId: 101, status: 'success' },
      { stepId: 102, status: 'failed' },
    ]);

    const result = await run();

    expect(result.scenarioStatus).toBe('completed');
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
    );
  });

  it("decides the scenario status by the scenario's stored isOptional flag", async () => {
    em.ScenarioCatalog.findOneOrFail.mockResolvedValue({ scenarioId: 20, isOptional: true });
    em.StepCatalog.find.mockResolvedValue([
      { stepId: 101, isOptional: true, pathGroup: null, pathChoice: null },
      { stepId: 102, isOptional: true, pathGroup: null, pathChoice: null },
    ]);
    em.ScenarioStep.find.mockResolvedValue([
      { stepId: 101, status: 'success' },
      { stepId: 102, status: 'failed' },
    ]);

    await expect(run()).resolves.toMatchObject({ scenarioStatus: 'failed' });

    expect(em.ScenarioCatalog.findOneOrFail).toHaveBeenCalledWith({
      where: { scenarioId: 20 },
      select: { scenarioId: true, isOptional: true },
    });
  });

  it('saves a failing result with its errors, replacing the previous row', async () => {
    em.ScenarioStep.findOne.mockResolvedValue({
      stepRunId: 55,
      certificationRunId: 7,
      scenarioId: 20,
      stepId: 101,
    });
    em.ScenarioStep.find.mockResolvedValue([{ stepId: 101, status: 'failed' }]);
    (readBrunoReport as jest.Mock).mockResolvedValue(fixture('partial-record'));

    const result = await run();

    expect(result.status).toBe('failed');
    expect(result.scenarioStatus).toBe('failed');
    expect(em.ScenarioStep.create).not.toHaveBeenCalled();
    expect(em.ScenarioStep.save).toHaveBeenCalledWith(
      expect.objectContaining({ stepRunId: 55, status: 'failed' }),
    );
    expect(em.ScenarioStepError.save).toHaveBeenCalledWith([
      {
        stepRunId: 55,
        kind: 'assertion',
        field: 'birthCity',
        expected: 'Not empty',
        observed: 'Empty text',
        message: "expected '' not to be empty",
      },
      expect.objectContaining({ kind: 'assertion', field: 'middleName', observed: 'Missing' }),
    ]);
    expect(result.errors).toHaveLength(2);
    expect(result.responseStatus).toBe(200);
  });

  it('clears the status and snapshot when a re-run never sent the request', async () => {
    em.ScenarioStep.findOne.mockResolvedValue({
      stepRunId: 55,
      certificationRunId: 7,
      scenarioId: 20,
      stepId: 101,
      responseStatus: 200,
      responseSnapshot: { state: 'body', body: '[]' },
    });
    em.ScenarioStep.find.mockResolvedValue([{ stepId: 101, status: 'failed' }]);
    (readBrunoReport as jest.Mock).mockResolvedValue(fixture('unreachable'));

    const result = await run();

    expect(result.responseStatus).toBeNull();
    expect(em.ScenarioStep.save).toHaveBeenCalledWith(
      expect.objectContaining({ stepRunId: 55, responseStatus: null, responseSnapshot: null }),
    );
  });

  it('keeps the stored captured values when the run does not complete', async () => {
    (runBrunoCli as jest.Mock).mockResolvedValue({
      exitCode: null,
      timedOut: true,
      stderrTail: '',
    });
    em.ScenarioStep.find.mockResolvedValue([{ stepId: 101, status: 'failed' }]);

    const result = await run();

    expect(result.status).toBe('failed');
    expect(result.errors).toEqual([
      {
        kind: 'exception',
        field: null,
        expected: null,
        observed: null,
        message: INCOMPLETE_RUN_MESSAGE,
      },
    ]);
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({ capturedVars: { firstStudentUniqueId: 'old' } }),
    );
  });

  it('still saves the result when removing the workspace fails, and warns', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    dispose.mockRejectedValue(new Error(`EBUSY: ${TOKEN}`));

    const result = await run();

    expect(result.status).toBe('success');
    expect(em.ScenarioStep.save).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/step 101.*workspace cleanup failed/));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
  });

  it('drops tampered stored captured values, restores none, and logs only the keys', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    runScenarioRepository.findOne.mockResolvedValue({
      capturedVars: { tamperedKey: { nested: 'hidden-value-123' }, okKey: 'fine' },
    });

    await run();

    expect(createRunWorkspace).toHaveBeenCalledWith(expect.objectContaining({ restoredVars: {} }));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('tamperedKey');
    expect(logged).toContain('101');
    expect(logged).not.toContain('hidden-value-123');
    expect(logged).not.toContain('fine');
  });

  it('does not warn when there are no stored captured values', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    runScenarioRepository.findOne.mockResolvedValue(null);
    await run();
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs the keys, not the values, of a captured body that fails validation, and keeps stored values', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const report = fixture('step-passed');
    report[0].results[2].request.data = JSON.stringify({ badKey: { inner: 'leaky-value-456' } });
    (readBrunoReport as jest.Mock).mockResolvedValue(report);

    await run();

    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('badKey');
    expect(logged).toContain('101');
    expect(logged).not.toContain('leaky-value-456');
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({ capturedVars: { firstStudentUniqueId: 'old' } }),
    );
  });

  it('removes the workspace even when the CLI throws', async () => {
    (runBrunoCli as jest.Mock).mockRejectedValue(new Error('spawn failed'));
    await expect(run()).rejects.toThrow('spawn failed');
    expect(dispose).toHaveBeenCalled();
  });

  it('saves the result under the given run, and neither looks up nor creates a run', async () => {
    await run();
    expect(runRepository.findOne).not.toHaveBeenCalled();
    expect(runRepository.create).not.toHaveBeenCalled();
    expect(runRepository.save).not.toHaveBeenCalled();
    expect(em.ScenarioStep.save).toHaveBeenCalledWith(
      expect.objectContaining({ certificationRunId: 7 }),
    );
  });

  it("sends the step to the run's data store", async () => {
    await run({ certificationRun: makeRun({ odsId: 8 }) });
    expect(targetService.resolve).toHaveBeenCalledWith({ sbEnvironment, edfiTenant, odsId: 8 });
  });

  it.each([
    'READY_FOR_REVIEW',
    'IN_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'APPROVED',
    'REJECTED',
  ])('returns 409 and saves nothing while the run is %s', async (status) => {
    await expect(run({ certificationRun: makeRun({ status }) })).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.runLocked,
    });
    expect(targetService.resolve).not.toHaveBeenCalled();
    expect(runBrunoCli).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('runs steps while the run is Changes requested', async () => {
    await expect(
      run({ certificationRun: makeRun({ status: 'CHANGES_REQUESTED' }) }),
    ).resolves.toMatchObject({ status: 'success' });
  });

  it('refuses with the loading 503 while the runtime is loading, without running anything', async () => {
    artifactService.runtimeState = 'loading';
    const result = run();
    await expect(result).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(result).rejects.not.toBeInstanceOf(CertificationRuntimeFailedException);
    await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeLoading);
    expect(runBrunoCli).not.toHaveBeenCalled();
  });

  it('refuses with the failed 503 once the runtime has failed, without running anything', async () => {
    artifactService.runtimeState = 'failed';
    const result = run();
    await expect(result).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
    await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.runtimeFailed);
    expect(runBrunoCli).not.toHaveBeenCalled();
  });

  it('refuses with the failed 503 when the Bruno CLI file is missing, without running anything', async () => {
    cliExists = false;
    await expect(run()).rejects.toBeInstanceOf(CertificationRuntimeFailedException);
    expect(runBrunoCli).not.toHaveBeenCalled();
    expect(createRunWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a run of a model that cannot run yet with 409 before resolving a target or running anything', async () => {
    const result = run({ certificationRun: makeRun({ certificationModel: 'ASSESSMENTS' }) });

    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(result).rejects.toThrow("Running ASSESSMENTS scenarios isn't available yet.");
    expect(stepRepository.findOne).not.toHaveBeenCalled();
    expect(targetService.resolve).not.toHaveBeenCalled();
    expect(runBrunoCli).not.toHaveBeenCalled();
  });

  it('refuses a run of a model that cannot run yet with 409, not 503, while the runtime is not ready', async () => {
    artifactService.runtimeState = 'failed';
    await expect(
      run({ certificationRun: makeRun({ certificationModel: 'ASSESSMENTS' }) }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    ['inactive', { isActive: false }],
    ['from an earlier artifact', { artifactVersion: 'v2.0.0' }],
  ])(
    'refuses with 409 when the run catalog is %s, before touching the steps',
    async (_label, change) => {
      const catalogVersion = { ...makeStep().scenario.domain.catalogVersion, ...change };
      const result = run({ certificationRun: makeRun({ catalogVersion }) });

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toThrow(CERT_RUN_MESSAGES.catalogOutdated);
      expect(stepRepository.findOne).not.toHaveBeenCalled();
    },
  );

  it('returns 404 for a step of another catalog version than the run', async () => {
    const step = makeStep();
    step.scenario.domain.catalogVersionId = 4;
    stepRepository.findOne.mockResolvedValue(step);
    await expect(run()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns 404 for a run without a catalog version', async () => {
    await expect(
      run({ certificationRun: makeRun({ catalogVersionId: null }) }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['an unsupported SIS version', { catalogVersionId: 2, dataStandardVersion: 'v4' }],
    ['no catalog', null],
  ])('rejects a run with %s before touching the catalog', async (_name, catalogVersion) => {
    await expect(run({ certificationRun: makeRun({ catalogVersion }) })).rejects.toMatchObject({
      status: 400,
    });
    expect(stepRepository.findOne).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', () => null],
    ['disabled', () => ({ ...makeStep(), isEnabled: false })],
    [
      'from another SIS version',
      () => {
        const s = makeStep();
        s.scenario.domain.catalogVersion.dataStandardVersion = 'v4';
        return s;
      },
    ],
    [
      'from a catalog of a model that cannot run yet',
      () => {
        const s = makeStep();
        s.scenario.domain.catalogVersion.certificationType = 'ASSESSMENTS';
        return s;
      },
    ],
    [
      'from an inactive catalog',
      () => {
        const s = makeStep();
        s.scenario.domain.catalogVersion.isActive = false;
        return s;
      },
    ],
    [
      'from another artifact',
      () => {
        const s = makeStep();
        s.scenario.domain.catalogVersion.artifactVersion = 'v9';
        return s;
      },
    ],
  ])('returns 404 for a step that is %s', async (_label, step) => {
    stepRepository.findOne.mockResolvedValue(step());
    await expect(run()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects invalid inputs without running Bruno', async () => {
    await expect(run({ inputs: { notAnInput: 'x' } })).rejects.toMatchObject({ status: 400 });
    expect(runBrunoCli).not.toHaveBeenCalled();
  });

  it('takes the expected inputs from the step file, so disabled ~ params are not required', async () => {
    // The file has `~schoolId: [ENTER ...]` disabled, so only studentUniqueId is an input.
    await run({ inputs: { studentUniqueId: 'S1' } });
    expect(readStepInputNames).toHaveBeenCalledWith('/sis', [
      'v5',
      'Student',
      'Students',
      '01 - 1st Student is valid.bru',
    ]);
    await expect(run({ inputs: { studentUniqueId: 'S1', schoolId: '1' } })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('returns 409 while another step of the same scenario is running', async () => {
    let finish: (value: unknown) => void = () => undefined;
    (runBrunoCli as jest.Mock).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const first = run();
    await new Promise((resolve) => setImmediate(resolve));

    await expect(run()).rejects.toBeInstanceOf(ConflictException);

    finish({ exitCode: 0, timedOut: false, stderrTail: '' });
    await first;
  });

  it('returns 503 at the concurrency cap', async () => {
    const limiter = (service as unknown as { runLimiter: { tryAcquire: jest.Mock } }).runLimiter;
    jest.spyOn(limiter, 'tryAcquire').mockReturnValue('at-capacity');
    await expect(run()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('never logs the token', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    (runBrunoCli as jest.Mock).mockResolvedValue({
      exitCode: 1,
      timedOut: false,
      stderrTail: `boom ${TOKEN}`,
    });
    (readBrunoReport as jest.Mock).mockResolvedValue(null);

    await run();

    const logged = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain(TOKEN);
  });

  it('keeps the token out of everything saved, returned or logged, wherever a report echoes it', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const echoed = `Bearer ${TOKEN}`;
    const report = fixture('partial-record');
    const step = report[0].results[1];
    step.response.data = [{ echo: echoed }];
    step.assertionResults = [
      {
        lhsExpr: echoed,
        rhsExpr: `eq ${echoed}`,
        operator: 'eq',
        rhsOperand: echoed,
        status: 'fail',
        error: echoed,
      },
    ];
    step.postResponseTestResults = [{ description: echoed, status: 'fail', error: echoed }];
    report[0].results[2].request.data = JSON.stringify({ echoedKey: echoed });
    (readBrunoReport as jest.Mock).mockResolvedValue(report);
    (runBrunoCli as jest.Mock).mockResolvedValue({
      exitCode: 1,
      timedOut: false,
      stderrTail: `boom ${TOKEN}`,
    });

    const result = await run();

    const sinks = Object.values(em).flatMap((repository) =>
      ['save', 'update', 'delete'].flatMap((method) => repository[method]?.mock.calls ?? []),
    );
    const saved = JSON.stringify([
      sinks,
      runRepository.save.mock.calls,
      result,
      log.mock.calls,
      warn.mock.calls,
    ]);
    expect(sinks.length).toBeGreaterThan(0);
    expect(result.errors).toHaveLength(2);
    expect(em.ScenarioStep.save).toHaveBeenCalledWith(
      expect.objectContaining({ responseSnapshot: expect.objectContaining({ state: 'body' }) }),
    );
    expect(saved).not.toContain(TOKEN);
    expect(JSON.stringify(warn.mock.calls)).toContain('echoedKey');
    expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
      expect.objectContaining({ capturedVars: { firstStudentUniqueId: 'old' } }),
    );
  });
  describe('MTSS steps', () => {
    const MTSS_CATALOG_VERSION = {
      catalogVersionId: 3,
      certificationType: 'MTSS',
      isActive: true,
      dataStandardVersion: 'v5',
      artifactVersion: 'v2.1.0',
    };
    const needs = [{ scenario: 'Publish', vars: ['interventionId'] }];
    const mtssRun = () =>
      makeRun({ certificationModel: 'MTSS', catalogVersion: MTSS_CATALOG_VERSION });
    const runMtss = () => run({ certificationRun: mtssRun(), inputs: {} });
    const staffChoice = (scenarioId: number, pathChoice: number) => ({
      scenarioId,
      name: `Staff [PATH ${pathChoice}]`,
      displayOrder: scenarioId,
      pathGroup: 'staff-delivery',
      pathChoice,
      needs: null,
    });
    const onStaffPath = (stepId: number, pathChoice: number | null) => ({
      stepId,
      isOptional: false,
      pathGroup: pathChoice === null ? null : 'staff-delivery',
      pathChoice,
    });
    const stepOfPathScenario = async (scenarioId: number, pathChoice: number) => {
      const step = await stepRepository.findOne();
      return {
        ...step,
        scenarioId,
        scenario: { ...step.scenario, ...staffChoice(scenarioId, pathChoice), provides: [] },
      };
    };
    const capture = (values: object) => {
      const report = fixture('step-passed');
      report[0].results[2].request.data = JSON.stringify(values);
      (readBrunoReport as jest.Mock).mockResolvedValue(report);
    };

    beforeEach(() => {
      stepRepository.findOne.mockResolvedValue({
        stepId: 201,
        scenarioId: 40,
        fileName: '01 - Record.bru',
        isEnabled: true,
        pathGroup: null,
        pathChoice: null,
        scenario: {
          scenarioId: 40,
          name: 'Record',
          displayOrder: 2,
          isEnabled: true,
          pathGroup: null,
          pathChoice: null,
          needs,
          provides: ['recordId'],
          domain: {
            name: 'Interventions',
            isEnabled: true,
            catalogVersionId: 3,
            catalogVersion: MTSS_CATALOG_VERSION,
          },
        },
      });
      scenarioRepository.find.mockResolvedValue([
        {
          scenarioId: 30,
          name: 'Publish',
          displayOrder: 1,
          pathGroup: null,
          pathChoice: null,
          needs: null,
        },
        {
          scenarioId: 40,
          name: 'Record',
          displayOrder: 2,
          pathGroup: null,
          pathChoice: null,
          needs,
        },
      ]);
      runScenarioRepository.find.mockResolvedValue([
        {
          scenarioId: 30,
          status: 'inprogress',
          capturedVars: { interventionId: 'I1', unlisted: 'u' },
        },
      ]);
      runScenarioRepository.findOne.mockResolvedValue(null);
      (readStepInputNames as jest.Mock).mockResolvedValue([]);
    });

    it('uses the MTSS collection for the input names and the workspace', async () => {
      await runMtss();

      expect(artifactService.collectionRoot).toHaveBeenCalledWith('MTSS');
      expect(readStepInputNames).toHaveBeenCalledWith('/mtss', [
        'v5',
        'Interventions',
        'Record',
        '01 - Record.bru',
      ]);
      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ collectionRoot: '/mtss' }),
      );
    });

    it("reads the enabled scenarios of the run's catalog version and the run's scenario rows", async () => {
      await runMtss();

      expect(scenarioRepository.find).toHaveBeenCalledWith({
        where: { isEnabled: true, domain: { isEnabled: true, catalogVersionId: 3 } },
        select: {
          scenarioId: true,
          name: true,
          displayName: true,
          displayOrder: true,
          pathGroup: true,
          pathChoice: true,
          needs: true,
          isOptional: true,
        },
      });
      expect(runScenarioRepository.find).toHaveBeenCalledWith({
        where: { certificationRunId: 7 },
        select: { scenarioId: true, status: true, capturedVars: true },
      });
    });

    it('refuses with 409 before execution when needed values do not exist yet', async () => {
      runScenarioRepository.find.mockResolvedValue([]);
      const limiter = (service as unknown as { runLimiter: { tryAcquire: jest.Mock } }).runLimiter;
      const tryAcquire = jest.spyOn(limiter, 'tryAcquire');

      const result = runMtss();

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toMatchObject({
        status: 409,
        message: certStepNeedsMessage([{ scenarioName: 'Publish', anyOfPathChoices: [] }]),
      });
      expect(
        CERT_RUN_MESSAGES.missingNeeds([{ scenarioName: 'Publish', anyOfPathChoices: [] }]),
      ).toBe("Run 'Publish' first.");
      expect(readStepInputNames).not.toHaveBeenCalled();
      expect(tryAcquire).not.toHaveBeenCalled();
      expect(targetService.resolve).not.toHaveBeenCalled();
      expect(runBrunoCli).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('runs once the needed scenario is completed, even without its values', async () => {
      runScenarioRepository.find.mockResolvedValue([
        { scenarioId: 30, status: 'completed', capturedVars: null },
      ]);

      await expect(runMtss()).resolves.toMatchObject({ status: 'success' });
      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ restoredVars: {} }),
      );
    });

    it('restores only the needed vars when the scenario has none of its own', async () => {
      await runMtss();

      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ restoredVars: { interventionId: 'I1' } }),
      );
    });

    it('restores the needed vars with its own captured values winning on a clash', async () => {
      runScenarioRepository.findOne.mockResolvedValue({
        capturedVars: { interventionId: 'own-I', recordId: 'R0' },
      });

      await runMtss();

      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ restoredVars: { interventionId: 'own-I', recordId: 'R0' } }),
      );
    });

    it("gives a path step only its own path's values, even when the other path has some too", async () => {
      const staffNeeds = [
        { scenario: 'Staff [PATH 1]', vars: ['staffId'] },
        { scenario: 'Staff [PATH 2]', vars: ['staffId'] },
      ];
      const step = await stepRepository.findOne();
      stepRepository.findOne.mockResolvedValue({
        ...step,
        pathGroup: 'staff-delivery',
        pathChoice: 1,
        scenario: { ...step.scenario, needs: staffNeeds },
      });
      stepRepository.find.mockResolvedValue([onStaffPath(201, 1), onStaffPath(202, 2)]);
      scenarioRepository.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      runScenarioRepository.find.mockResolvedValue([
        { scenarioId: 31, status: 'inprogress', capturedVars: { staffId: 'S1' } },
        { scenarioId: 32, status: 'inprogress', capturedVars: { staffId: 'S2' } },
      ]);

      await runMtss();

      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({ restoredVars: { staffId: 'S1' } }),
      );
    });

    it("refuses the other path's step in a shared scenario once a path scenario completed", async () => {
      const step = await stepRepository.findOne();
      stepRepository.findOne.mockResolvedValue({
        ...step,
        pathGroup: 'staff-delivery',
        pathChoice: 2,
      });
      stepRepository.find.mockResolvedValue([onStaffPath(201, 2), onStaffPath(202, 1)]);
      scenarioRepository.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      runScenarioRepository.find.mockResolvedValue([
        { scenarioId: 30, status: 'completed', capturedVars: null },
        { scenarioId: 31, status: 'completed', capturedVars: null },
      ]);

      await expect(runMtss()).rejects.toMatchObject({
        status: 409,
        message: 'Not required: you completed PATH 1.',
      });
      expect(stepRepository.find).toHaveBeenCalledWith({
        where: { scenarioId: 40, isEnabled: true },
        select: { stepId: true, isOptional: true, pathGroup: true, pathChoice: true },
      });
      expect(stepRunRepository.find).toHaveBeenCalledWith({
        where: { certificationRunId: 7, scenarioId: 40 },
        select: { stepId: true, status: true },
      });
      expect(runBrunoCli).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('refuses a step of the other path scenario once one path scenario completed', async () => {
      stepRepository.findOne.mockResolvedValue(await stepOfPathScenario(32, 2));
      scenarioRepository.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      runScenarioRepository.find.mockResolvedValue([
        { scenarioId: 31, status: 'completed', capturedVars: null },
      ]);

      await expect(runMtss()).rejects.toMatchObject({
        status: 409,
        message: CERT_RUN_MESSAGES.pathTaken(1),
      });
      expect(stepRunRepository.find).not.toHaveBeenCalled();
      expect(runBrunoCli).not.toHaveBeenCalled();
    });

    it('runs a step of either path scenario while no path is taken', async () => {
      stepRepository.findOne.mockResolvedValue(await stepOfPathScenario(32, 2));
      scenarioRepository.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      runScenarioRepository.find.mockResolvedValue([
        { scenarioId: 31, status: 'failed', capturedVars: null },
      ]);

      await expect(runMtss()).resolves.toMatchObject({ status: 'success' });
    });

    it('makes a shared scenario follow the path a path scenario just completed', async () => {
      stepRepository.findOne.mockResolvedValue(await stepOfPathScenario(31, 1));
      scenarioRepository.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      runScenarioRepository.find.mockResolvedValue([]);
      const rows: Record<number, { scenarioId: number; status: string }> = {
        31: { scenarioId: 31, status: 'inprogress' },
        40: { scenarioId: 40, status: 'completed' },
      };
      em.ScenarioCatalog.find.mockResolvedValue([staffChoice(31, 1), staffChoice(32, 2)]);
      em.CertificationRunScenario.findOne.mockImplementation(
        async ({ where }) => rows[where.scenarioId] ?? null,
      );
      em.CertificationRunScenario.find.mockImplementation(async ({ where }) =>
        where.scenarioId.value.map((id: number) => rows[id]).filter(Boolean),
      );
      const stepsByScenario: Record<number, object[]> = {
        31: [onStaffPath(201, null)],
        40: [onStaffPath(410, null), onStaffPath(411, 1), onStaffPath(412, 2)],
      };
      em.StepCatalog.find.mockImplementation(async ({ where }) =>
        where.pathGroup
          ? [{ scenarioId: 40 }, { scenarioId: 40 }]
          : stepsByScenario[where.scenarioId],
      );
      const runsByScenario: Record<number, object[]> = {
        31: [{ stepId: 201, status: 'success' }],
        40: [
          { stepId: 410, status: 'success' },
          { stepId: 412, status: 'success' },
        ],
      };
      em.ScenarioStep.find.mockImplementation(
        async ({ where }) => runsByScenario[where.scenarioId],
      );

      await expect(runMtss()).resolves.toMatchObject({ scenarioStatus: 'completed' });

      expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
        expect.objectContaining({ scenarioId: 40, status: 'inprogress' }),
      );
    });

    it('does not store unchanged injected values', async () => {
      em.CertificationRunScenario.findOne.mockResolvedValue(null);
      capture({ interventionId: 'I1', recordId: 'R1' });

      await runMtss();

      expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
        expect.objectContaining({ capturedVars: { recordId: 'R1' } }),
      );
    });

    it('stores an injected value the step changed', async () => {
      em.CertificationRunScenario.findOne.mockResolvedValue(null);
      capture({ interventionId: 'I2', recordId: 'R1' });

      await runMtss();

      expect(em.CertificationRunScenario.save).toHaveBeenCalledWith(
        expect.objectContaining({ capturedVars: { interventionId: 'I2', recordId: 'R1' } }),
      );
    });

    it('leaves SIS steps on the SIS collection without reading other scenarios', async () => {
      stepRepository.findOne.mockResolvedValue(makeStep());
      runScenarioRepository.findOne.mockResolvedValue({
        capturedVars: { firstStudentUniqueId: 'old' },
      });
      (readStepInputNames as jest.Mock).mockResolvedValue(['studentUniqueId']);

      await run();

      expect(artifactService.collectionRoot).toHaveBeenCalledWith('SIS');
      expect(artifactService.collectionRoot).not.toHaveBeenCalledWith('MTSS');
      expect(createRunWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          collectionRoot: '/sis',
          restoredVars: { firstStudentUniqueId: 'old' },
        }),
      );
      expect(scenarioRepository.find).not.toHaveBeenCalled();
      expect(runScenarioRepository.find).not.toHaveBeenCalled();
    });
  });
});

describe('positiveNumber', () => {
  it.each([
    ['abc', 5],
    ['0', 5],
    ['-5', 5],
    [undefined, 5],
    [null, 5],
    ['', 5],
    [Infinity, 5],
    ['30000', 30000],
    [2, 2],
  ])('turns %j into %j', (value, expected) => {
    expect(positiveNumber(value, 5)).toBe(expected);
  });
});

describe('transitionRun', () => {
  let update: jest.Mock;
  let insert: jest.Mock;
  let em: { getRepository: jest.Mock };
  const actor = { actorId: 11, catalogVersionId: 3 };

  beforeEach(() => {
    update = jest.fn().mockResolvedValue({ affected: 1 });
    insert = jest.fn().mockResolvedValue({});
    em = {
      getRepository: jest.fn((entity) =>
        entity === CertificationRunEvent ? { insert } : { update },
      ),
    };
  });

  it('updates the run guarded by its current status and resolves when one row changed', async () => {
    await expect(
      transitionRun(em as never, 7, 'IN_REVIEW', 'APPROVED', {
        ...actor,
        extra: { submittedAt: null },
      }),
    ).resolves.toBeUndefined();
    expect(em.getRepository).toHaveBeenCalledWith(CertificationRun);
    expect(update).toHaveBeenCalledWith(
      { certificationRunId: 7, status: 'IN_REVIEW' },
      {
        status: 'APPROVED',
        updatedAt: expect.any(Date),
        statusChangedAt: expect.any(Date),
        submittedAt: null,
      },
    );
    const [, changes] = update.mock.calls[0];
    expect(changes.statusChangedAt).toBe(changes.updatedAt);
  });

  it('writes one event after the guarded update', async () => {
    await transitionRun(em as never, 7, 'IN_REVIEW', 'APPROVED', { ...actor, commentId: 5 });
    const [, changes] = update.mock.calls[0];
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith({
      certificationRunId: 7,
      event: 'APPROVED',
      fromStatus: 'IN_REVIEW',
      toStatus: 'APPROVED',
      catalogVersionId: 3,
      userId: 11,
      certificationRunCommentId: 5,
      createdAt: changes.statusChangedAt,
    });
    expect(insert.mock.calls[0][0].createdAt).toBe(changes.statusChangedAt);
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(insert.mock.invocationCallOrder[0]);
  });

  it('records no comment when the change carries none', async () => {
    await transitionRun(em as never, 7, 'READY_FOR_REVIEW', 'IN_REVIEW', {
      actorId: 11,
      catalogVersionId: null,
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'PICKED_UP',
        userId: 11,
        catalogVersionId: null,
        certificationRunCommentId: null,
      }),
    );
  });

  it('uses a given statusChangedAt as the event time', async () => {
    const at = new Date('2026-11-24T10:00:00Z');
    await transitionRun(em as never, 7, 'DRAFT', 'READY_FOR_REVIEW', {
      ...actor,
      extra: { statusChangedAt: at, submittedAt: at },
    });
    expect(update.mock.calls[0][1]).toMatchObject({ updatedAt: at, statusChangedAt: at });
    expect(insert.mock.calls[0][0].createdAt).toBe(at);
  });

  it('returns a conflict when the status changed after it was read', async () => {
    update.mockResolvedValue({ affected: 0 });
    await expect(
      transitionRun(em as never, 7, 'IN_REVIEW', 'APPROVED', actor),
    ).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.invalidTransition,
    });
  });

  it('writes no event when the status changed meanwhile', async () => {
    update.mockResolvedValue({ affected: 0 });
    await expect(
      transitionRun(em as never, 7, 'READY_FOR_REVIEW', 'IN_REVIEW', actor),
    ).rejects.toMatchObject({ status: 409 });
    expect(insert).not.toHaveBeenCalled();
  });

  it('refuses Draft straight to Approved without updating', async () => {
    await expect(transitionRun(em as never, 7, 'DRAFT', 'APPROVED', actor)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.invalidTransition,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('writes no event for a refused transition', async () => {
    await expect(transitionRun(em as never, 7, 'DRAFT', 'APPROVED', actor)).rejects.toMatchObject({
      status: 409,
    });
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('CertificationService.sendToReview', () => {
  let runUpdate: jest.Mock;
  let scenarioFind: jest.Mock;
  let runScenarioFind: jest.Mock;
  let eventInsert: jest.Mock;
  let dataSource: { transaction: jest.Mock };
  let service: CertificationService;

  const run = (status: string) =>
    ({ certificationRunId: 7, status, catalogVersionId: 11 }) as Parameters<
      CertificationService['sendToReview']
    >[0];

  let runRow: { status: string };

  const catalogScenarios = () => [
    { scenarioId: 1, pathGroup: null },
    { scenarioId: 2, pathGroup: null },
    { scenarioId: 3, pathGroup: null },
  ];
  const runScenarios = (status = 'completed') =>
    [1, 2, 3].map((scenarioId) => ({ scenarioId, status }));
  const staffDeliveryCatalog = () => [
    { scenarioId: 1, pathGroup: null },
    { scenarioId: 2, pathGroup: 'staff-delivery' },
    { scenarioId: 3, pathGroup: 'staff-delivery' },
  ];

  beforeEach(() => {
    runRow = { status: 'DRAFT' };
    runUpdate = jest.fn(async (_where, set: { status: string }) => {
      runRow.status = set.status;
      return { affected: 1 };
    });
    scenarioFind = jest.fn().mockResolvedValue(catalogScenarios());
    runScenarioFind = jest.fn().mockResolvedValue(runScenarios());
    eventInsert = jest.fn().mockResolvedValue({});
    const em: Record<string, Record<string, jest.Mock>> = {
      [CertificationRun.name]: { update: runUpdate },
      [CertificationRunEvent.name]: { insert: eventInsert },
      [ScenarioCatalog.name]: { find: scenarioFind },
      [CertificationRunScenario.name]: { find: runScenarioFind },
    };
    dataSource = {
      // Like a real transaction: a callback that throws undoes the run's status update.
      transaction: jest.fn(async (work) => {
        const before = { ...runRow };
        try {
          return await work({ getRepository: (entity: { name: string }) => em[entity.name] });
        } catch (error) {
          runRow = before;
          throw error;
        }
      }),
    };
    service = new CertificationService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as never,
      {} as never,
      {} as never,
    );
  });

  it.each([
    ['DRAFT', 'READY_FOR_REVIEW'],
    ['CHANGES_REQUESTED', 'READY_FOR_REVIEW_WITH_CHANGES'],
  ] as const)('moves a %s run to %s when every scenario is completed', async (from, to) => {
    await expect(service.sendToReview(run(from), 4)).resolves.toBe(to);
    expect(runUpdate).toHaveBeenCalledWith(
      { certificationRunId: 7, status: from },
      {
        status: to,
        updatedAt: expect.any(Date),
        statusChangedAt: expect.any(Date),
        submittedAt: expect.any(Date),
      },
    );
    const payload = runUpdate.mock.calls[0][1];
    expect(payload.statusChangedAt).toBe(payload.updatedAt);
    expect(payload.submittedAt).toBe(payload.statusChangedAt);
  });

  it.each([
    'READY_FOR_REVIEW',
    'IN_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'APPROVED',
    'REJECTED',
  ])('refuses a %s run without opening a transaction', async (from) => {
    await expect(service.sendToReview(run(from), 4)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.invalidTransition,
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses when the status changed after it was read', async () => {
    runUpdate.mockResolvedValue({ affected: 0 });
    await expect(service.sendToReview(run('DRAFT'), 4)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.invalidTransition,
    });
    expect(scenarioFind).not.toHaveBeenCalled();
  });

  it('puts the status back when a scenario is not completed', async () => {
    runScenarioFind.mockResolvedValue([
      { scenarioId: 1, status: 'completed' },
      { scenarioId: 2, status: 'completed' },
      { scenarioId: 3, status: 'inprogress' },
    ]);
    await expect(service.sendToReview(run('DRAFT'), 4)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.notAllScenariosCompleted,
    });
    expect(runUpdate).toHaveBeenCalled();
    expect(runRow.status).toBe('DRAFT');
  });

  it.each([
    ['SUBMITTED', 'DRAFT', 'READY_FOR_REVIEW'],
    ['RESUBMITTED', 'CHANGES_REQUESTED', 'READY_FOR_REVIEW_WITH_CHANGES'],
  ] as const)('records %s from %s with the sender', async (event, from, to) => {
    await service.sendToReview(run(from), 4);
    const payload = runUpdate.mock.calls[0][1];
    expect(eventInsert).toHaveBeenCalledTimes(1);
    expect(eventInsert).toHaveBeenCalledWith({
      certificationRunId: 7,
      event,
      fromStatus: from,
      toStatus: to,
      catalogVersionId: 11,
      userId: 4,
      certificationRunCommentId: null,
      createdAt: payload.submittedAt,
    });
  });

  it('a refused send leaves no event: it throws after the insert, so the transaction rolls back', async () => {
    runScenarioFind.mockResolvedValue(runScenarios('failed'));
    await expect(service.sendToReview(run('DRAFT'), 4)).rejects.toMatchObject({ status: 409 });
    expect(eventInsert).toHaveBeenCalledTimes(1);
    await expect(dataSource.transaction.mock.results[0].value).rejects.toMatchObject({
      status: 409,
    });
  });

  it('shares the "every scenario" message with the Scenarios page', () => {
    expect(CERT_RUN_MESSAGES.notAllScenariosCompleted).toBe(CERT_NOT_ALL_SCENARIOS_COMPLETED);
  });

  it('refuses a run without a catalog version', async () => {
    await expect(
      service.sendToReview({ certificationRunId: 7, status: 'DRAFT', catalogVersionId: null }, 4),
    ).rejects.toMatchObject({ status: 409, message: CERT_RUN_MESSAGES.invalidTransition });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses a catalog version with no enabled scenarios', async () => {
    scenarioFind.mockResolvedValue([]);
    runScenarioFind.mockResolvedValue([]);
    await expect(service.sendToReview(run('DRAFT'), 4)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.notAllScenariosCompleted,
    });
  });

  it('updates the run before reading scenarios, so a step save cannot slip in between', async () => {
    await service.sendToReview(run('DRAFT'), 4);
    expect(runUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      scenarioFind.mock.invocationCallOrder[0],
    );
    expect(runUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      runScenarioFind.mock.invocationCallOrder[0],
    );
  });

  it("reads only enabled scenarios in enabled domains of the run's catalog version", async () => {
    await service.sendToReview(run('DRAFT'), 4);
    const enabledScenario = { isEnabled: true, domain: { isEnabled: true, catalogVersionId: 11 } };
    expect(scenarioFind).toHaveBeenCalledWith({
      where: enabledScenario,
      select: { scenarioId: true, pathGroup: true, isOptional: true },
    });
    expect(runScenarioFind).toHaveBeenCalledWith({
      where: { certificationRunId: 7, scenario: enabledScenario },
      select: { scenarioId: true, status: true },
    });
  });

  it('passes with one path choice completed and the other never run', async () => {
    scenarioFind.mockResolvedValue(staffDeliveryCatalog());
    runScenarioFind.mockResolvedValue([
      { scenarioId: 1, status: 'completed' },
      { scenarioId: 2, status: 'completed' },
    ]);
    await expect(service.sendToReview(run('DRAFT'), 4)).resolves.toBe('READY_FOR_REVIEW');
  });

  it('passes without an optional scenario that has no run row', async () => {
    scenarioFind.mockResolvedValue([
      { scenarioId: 1, pathGroup: null, isOptional: false },
      { scenarioId: 2, pathGroup: null, isOptional: true },
    ]);
    runScenarioFind.mockResolvedValue([{ scenarioId: 1, status: 'completed' }]);
    await expect(service.sendToReview(run('DRAFT'), 4)).resolves.toBe('READY_FOR_REVIEW');
  });

  it('refuses when the path group has no completed choice', async () => {
    scenarioFind.mockResolvedValue(staffDeliveryCatalog());
    runScenarioFind.mockResolvedValue([{ scenarioId: 1, status: 'completed' }]);
    await expect(service.sendToReview(run('DRAFT'), 4)).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.notAllScenariosCompleted,
    });
    expect(runRow.status).toBe('DRAFT');
  });
});

describe('CertificationService.withdraw', () => {
  let runUpdate: jest.Mock;
  let eventInsert: jest.Mock;
  let commentSave: jest.Mock;
  let commentCreate: jest.Mock;
  let snapshotUpdate: jest.Mock;
  let dataSource: { transaction: jest.Mock };
  let runRow: { status: string };
  let service: CertificationService;

  const run = (status: string, catalogVersionId: number | null = 11) =>
    ({ certificationRunId: 7, status, catalogVersionId }) as Parameters<
      CertificationService['withdraw']
    >[0];

  beforeEach(() => {
    runRow = { status: 'DRAFT' };
    runUpdate = jest.fn(async (_where, set: { status: string }) => {
      runRow.status = set.status;
      return { affected: 1 };
    });
    eventInsert = jest.fn().mockResolvedValue({});
    commentCreate = jest.fn((value) => value);
    commentSave = jest.fn(async (value) => ({ ...value, certificationRunCommentId: 21 }));
    snapshotUpdate = jest.fn().mockResolvedValue({ affected: 3 });
    const em: Record<string, Record<string, jest.Mock>> = {
      [CertificationRun.name]: { update: runUpdate },
      [CertificationRunEvent.name]: { insert: eventInsert },
      [CertificationRunComment.name]: { create: commentCreate, save: commentSave },
      [ScenarioStep.name]: { update: snapshotUpdate },
    };
    dataSource = {
      transaction: jest.fn(async (work) => {
        const before = { ...runRow };
        try {
          return await work({ getRepository: (entity: { name: string }) => em[entity.name] });
        } catch (error) {
          runRow = before;
          throw error;
        }
      }),
    };
    service = new CertificationService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as never,
      {} as never,
      {} as never,
    );
  });

  it.each([['DRAFT'], ['CHANGES_REQUESTED']])('withdraws a %s run', async (from) => {
    runRow.status = from;
    await expect(service.withdraw(run(from), 4, '  No longer certifying  ')).resolves.toBe(
      'WITHDRAWN',
    );
    expect(commentSave).toHaveBeenCalledWith({
      certificationRunId: 7,
      authorId: 4,
      decision: 'WITHDRAWN',
      text: 'No longer certifying',
    });
    expect(runUpdate).toHaveBeenCalledWith(
      { certificationRunId: 7, status: from },
      expect.objectContaining({ status: 'WITHDRAWN' }),
    );
    expect(eventInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        certificationRunId: 7,
        event: 'WITHDRAWN',
        fromStatus: from,
        toStatus: 'WITHDRAWN',
        userId: 4,
        certificationRunCommentId: 21,
      }),
    );
    expect(snapshotUpdate).toHaveBeenCalledWith(
      { certificationRunId: 7 },
      { responseSnapshot: null },
    );
  });

  it.each([
    'READY_FOR_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'IN_REVIEW',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN',
  ])('refuses a %s run with 409 without opening a transaction', async (from) => {
    await expect(service.withdraw(run(from), 4, 'x')).rejects.toMatchObject({
      status: 409,
      message: CERT_RUN_MESSAGES.invalidTransition,
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it.each([['   '], [undefined]])('refuses the reason %j with 400', async (reason) => {
    await expect(service.withdraw(run('DRAFT'), 4, reason)).rejects.toMatchObject({
      status: 400,
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('returns 409 and rolls back when the run changed meanwhile', async () => {
    runUpdate.mockResolvedValue({ affected: 0 });
    await expect(service.withdraw(run('DRAFT'), 4, 'x')).rejects.toMatchObject({ status: 409 });
    expect(runRow.status).toBe('DRAFT');
    expect(eventInsert).not.toHaveBeenCalled();
    expect(snapshotUpdate).not.toHaveBeenCalled();
  });

  it('withdraws a run with no catalog version', async () => {
    await expect(service.withdraw(run('DRAFT', null), 4, 'x')).resolves.toBe('WITHDRAWN');
    expect(eventInsert).toHaveBeenCalledWith(expect.objectContaining({ catalogVersionId: null }));
  });
});
