import { Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DataSource, Repository } from 'typeorm';
import {
  DomainCatalog,
  CatalogVersion,
  ScenarioCatalog,
  StepCatalog,
  StepParameterCatalog,
} from '@edanalytics/models-server';
import { CertModel } from '@edanalytics/models';
import { CatalogService } from './catalog.service';
import { ScenarioConfigError } from './scenario-config';

type ParsedParamLike = { name: string; type: string; description: string | null };
type ParsedStepLike = {
  stepName: string;
  fileName: string;
  displayName: string | null;
  seq: number;
  stepType: string;
  isOptional: boolean;
  pathGroup: string | null;
  pathChoice: number | null;
  params: ParsedParamLike[];
};
type ParsedScenarioLike = {
  name: string;
  displayName: string | null;
  displayOrder: number;
  pathGroup: string | null;
  pathChoice: number | null;
  needs: unknown[] | null;
  provides: string[] | null;
  steps: ParsedStepLike[];
};
type ParsedDomainLike = {
  name: string;
  displayName: string | null;
  displayOrder: number;
  scenarios: ParsedScenarioLike[];
};
type BruMetaLike = { name: string | null; seq: number | null };

// Mirrors the private surface of CatalogService that these tests exercise
// directly. Kept structurally compatible so we can access private members
// without resorting to `any`.
type CatalogServiceInternal = {
  syncVersion(
    artifactVersion: string,
    certificationType: CertModel,
    dataStandardVersion: string,
    versionRoot: string,
  ): Promise<void>;
  parseDomains(versionRoot: string): ParsedDomainLike[];
  parseMeta(folderBruPath: string): BruMetaLike;
  parseStepTypeMap(folderBruPath: string): Record<number, string> | null;
  extractInputParams(bruContent: string): ParsedParamLike[];
  extractContextParams(bruContent: string): ParsedParamLike[];
  extractReferenceParam(bruContent: string, stepType: string): ParsedParamLike[];
  inferStepType(fileName: string): string;
};

const asInternal = (svc: CatalogService): CatalogServiceInternal =>
  svc as unknown as CatalogServiceInternal;

jest.mock('@edanalytics/models-server', () => {
  class DomainCatalog {}
  class CatalogVersion {}
  class ScenarioCatalog {}
  class StepCatalog {}
  class StepParameterCatalog {}

  return {
    DomainCatalog,
    CatalogVersion,
    ScenarioCatalog,
    StepCatalog,
    StepParameterCatalog,
  };
});

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  readdirSync: jest.fn(),
  readFileSync: jest.fn(),
}));

type MockDirent = {
  name: string;
  isDirectory: () => boolean;
};

const dirent = (name: string, isDirectory = true): MockDirent => ({
  name,
  isDirectory: () => isDirectory,
});

describe('CatalogService', () => {
  const mockedFs = fs as jest.Mocked<typeof fs>;

  const catalogVersionRepo = {
    findOne: jest.fn(),
  };

  const qb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue(undefined),
  };

  const manager = {
    createQueryBuilder: jest.fn().mockReturnValue(qb),
    create: jest.fn(),
    save: jest.fn(),
  };

  const dataSource = {
    transaction: jest.fn(),
  };

  let service: CatalogService;

  beforeEach(() => {
    jest.clearAllMocks();

    manager.create.mockImplementation((entity: unknown, payload: Record<string, unknown>) => {
      if (entity === CatalogVersion) return { catalogVersionId: 1, ...payload };
      if (entity === DomainCatalog) return { domainId: 10, ...payload };
      if (entity === ScenarioCatalog) return { scenarioId: 20, ...payload };
      if (entity === StepCatalog) return { stepId: 30, ...payload };
      if (entity === StepParameterCatalog) return { parameterId: 40, ...payload };
      return payload;
    });

    manager.save.mockImplementation(async (entityOrObject: unknown, maybeObject?: unknown) => {
      return maybeObject ?? entityOrObject;
    });

    dataSource.transaction.mockImplementation(async (cb: (m: typeof manager) => Promise<void>) => {
      await cb(manager);
    });

    service = new CatalogService(
      catalogVersionRepo as unknown as Repository<CatalogVersion>,
      dataSource as unknown as DataSource,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  const useRealFs = () => {
    const actualFs = jest.requireActual<typeof fs>('fs');
    mockedFs.existsSync.mockImplementation(actualFs.existsSync);
    mockedFs.readdirSync.mockImplementation(actualFs.readdirSync as typeof fs.readdirSync);
    mockedFs.readFileSync.mockImplementation(actualFs.readFileSync as typeof fs.readFileSync);
  };

  const writeScenario = (
    root: string,
    dsv: string,
    scenario: string,
    files: Record<string, string>,
  ) => {
    const dir = path.join(root, dsv, 'Domain', scenario);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content);
    }
  };

  const stepBru = (name: string) => `meta {\n  name: ${name}\n  seq: 1\n}\n`;

  const createdOf = (entity: unknown) =>
    manager.create.mock.calls
      .filter(([e]) => e === entity)
      .map(([, payload]) => payload as Record<string, unknown>);

  describe('with temp collections', () => {
    let tmp: string;
    let sisRoot: string;
    let mtssRoot: string;

    beforeEach(() => {
      useRealFs();
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-sync-'));
      sisRoot = path.join(tmp, 'sis');
      mtssRoot = path.join(tmp, 'mtss');
      catalogVersionRepo.findOne.mockResolvedValue(null);
    });

    afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

    it('syncs SIS v5 and MTSS v5 without deactivating each other', async () => {
      writeScenario(sisRoot, 'v5', 'S1', { '01 - a.bru': stepBru('a') });
      writeScenario(mtssRoot, 'v5', 'M1', { '01 - a.bru': stepBru('a') });

      const skipped = await service.sync('v2.1.0', [
        { certificationType: 'SIS', root: sisRoot },
        { certificationType: 'MTSS', root: mtssRoot },
      ]);

      expect(skipped).toEqual([]);
      expect(qb.where).toHaveBeenCalledTimes(2);
      expect(qb.where).toHaveBeenNthCalledWith(
        1,
        'dataStandardVersion = :dsv AND certificationType = :certificationType AND isActive = :isActive',
        { dsv: 'v5', certificationType: 'SIS', isActive: true },
      );
      expect(qb.where).toHaveBeenNthCalledWith(
        2,
        'dataStandardVersion = :dsv AND certificationType = :certificationType AND isActive = :isActive',
        { dsv: 'v5', certificationType: 'MTSS', isActive: true },
      );
      expect(createdOf(CatalogVersion)).toEqual([
        expect.objectContaining({ certificationType: 'SIS', dataStandardVersion: 'v5' }),
        expect.objectContaining({ certificationType: 'MTSS', dataStandardVersion: 'v5' }),
      ]);
    });

    it('second sync of the same artifact is a no-op for every type', async () => {
      writeScenario(sisRoot, 'v5', 'S1', { '01 - a.bru': stepBru('a') });
      writeScenario(mtssRoot, 'v5', 'M1', { '01 - a.bru': stepBru('a') });
      catalogVersionRepo.findOne.mockResolvedValue({ catalogVersionId: 99 });

      await service.sync('v2.1.0', [
        { certificationType: 'SIS', root: sisRoot },
        { certificationType: 'MTSS', root: mtssRoot },
      ]);

      expect(catalogVersionRepo.findOne).toHaveBeenCalledWith({
        where: {
          certificationType: 'MTSS',
          artifactVersion: 'v2.1.0',
          dataStandardVersion: 'v5',
        },
      });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('stores scenario path, needs, provides and step optional/path', async () => {
      const needs = [{ scenario: 'Other', vars: ['x'] }];
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        '02 - [optional] - b.bru': stepBru('b'),
        'scenario.config.json': JSON.stringify({
          version: 1,
          path: { group: 'staff-delivery', choice: 2 },
          needs,
          provides: ['y'],
          steps: {
            '01 - a.bru': { path: { group: 'g', choice: 1 } },
            '02 - [optional] - b.bru': { optional: true },
          },
        }),
      });

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(createdOf(ScenarioCatalog)).toEqual([
        expect.objectContaining({
          pathGroup: 'staff-delivery',
          pathChoice: 2,
          needs,
          provides: ['y'],
          isOptional: false,
        }),
      ]);
      expect(createdOf(StepCatalog)).toEqual([
        expect.objectContaining({
          fileName: '01 - a.bru',
          isOptional: false,
          pathGroup: 'g',
          pathChoice: 1,
        }),
        expect.objectContaining({
          fileName: '02 - [optional] - b.bru',
          isOptional: true,
          pathGroup: null,
          pathChoice: null,
        }),
      ]);
    });

    it('marks a scenario whose steps are all optional', async () => {
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        '02 - b.bru': stepBru('b'),
        'scenario.config.json': JSON.stringify({
          version: 1,
          steps: {
            '01 - a.bru': { optional: true },
            '02 - b.bru': { optional: true },
          },
        }),
      });

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(createdOf(ScenarioCatalog)[0]).toMatchObject({ isOptional: true });
    });

    it('leaves a scenario with a required step unmarked', async () => {
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        '02 - b.bru': stepBru('b'),
        'scenario.config.json': JSON.stringify({
          version: 1,
          steps: { '01 - a.bru': { optional: true } },
        }),
      });

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(createdOf(ScenarioCatalog)[0]).toMatchObject({ isOptional: false });
    });

    it('leaves a scenario with no steps unmarked', async () => {
      writeScenario(mtssRoot, 'v5', 'M1', {
        'scenario.config.json': JSON.stringify({ version: 1 }),
      });

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(createdOf(ScenarioCatalog)[0]).toMatchObject({ isOptional: false });
      expect(createdOf(StepCatalog)).toEqual([]);
    });

    it('SIS scenarios get defaults', async () => {
      writeScenario(sisRoot, 'v5', 'S1', { '01 - a.bru': stepBru('a') });

      await service.sync('v2.1.0', [{ certificationType: 'SIS', root: sisRoot }]);

      expect(createdOf(ScenarioCatalog)[0]).toMatchObject({
        pathGroup: null,
        pathChoice: null,
        needs: null,
        provides: null,
        isOptional: false,
      });
      expect(createdOf(StepCatalog)[0]).toMatchObject({
        isOptional: false,
        pathGroup: null,
        pathChoice: null,
      });
    });

    it('a malformed config fails only that catalog', async () => {
      writeScenario(sisRoot, 'v5', 'S1', { '01 - a.bru': stepBru('a') });
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        'scenario.config.json': '{ not json',
      });
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(
        service.sync('v2.1.0', [
          { certificationType: 'MTSS', root: mtssRoot },
          { certificationType: 'SIS', root: sisRoot },
        ]),
      ).resolves.toEqual(['MTSS v5']);

      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('MTSS'));
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(createdOf(CatalogVersion)).toEqual([
        expect.objectContaining({ certificationType: 'SIS' }),
      ]);
    });

    it('syncVersion throws ScenarioConfigError without opening a transaction', async () => {
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        'scenario.config.json': '{}',
      });

      await expect(
        asInternal(service).syncVersion('v2.1.0', 'MTSS', 'v5', path.join(mtssRoot, 'v5')),
      ).rejects.toThrow(ScenarioConfigError);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('warns on a steps key that matches no .bru file', async () => {
      writeScenario(mtssRoot, 'v5', 'M1', {
        '01 - a.bru': stepBru('a'),
        'scenario.config.json': JSON.stringify({
          version: 1,
          steps: { 'missing.bru': { optional: true } },
        }),
      });
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('missing.bru'));
    });

    it('warns on a need naming no scenario and a step path group no scenario declares', async () => {
      writeScenario(mtssRoot, 'v5', 'Producer', { '01 - a.bru': stepBru('a') });
      writeScenario(mtssRoot, 'v5', 'Consumer', {
        '01 - a.bru': stepBru('a'),
        'scenario.config.json': JSON.stringify({
          version: 1,
          needs: [
            { scenario: 'Producer', vars: ['x'] },
            { scenario: 'Renamed Producer', vars: ['y'] },
          ],
          steps: { '01 - a.bru': { path: { group: 'renamed-group', choice: 1 } } },
        }),
      });
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await service.sync('v2.1.0', [{ certificationType: 'MTSS', root: mtssRoot }]);

      expect(warnSpy.mock.calls.map(([message]) => String(message))).toEqual([
        'MTSS v5: scenario "Consumer" needs unknown scenario "Renamed Producer"',
        'MTSS v5: step "01 - a.bru" of scenario "Consumer" is on path group "renamed-group", which no scenario declares',
      ]);
    });
  });

  describe('syncState', () => {
    it('is syncing until a sync finishes', () => {
      expect(service.syncState).toBe('syncing');
    });

    it('is synced after a sync, even one that skipped collections', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      mockedFs.existsSync.mockReturnValue(false);

      await service.sync('v2.1.0', [{ certificationType: 'SIS', root: '/missing-root' }]);

      expect(service.syncState).toBe('synced');
    });

    it('is failed, and rethrows, when a sync throws', async () => {
      mockedFs.existsSync.mockReturnValue(true);
      mockedFs.readdirSync.mockReturnValue([dirent('v5')] as unknown as ReturnType<
        typeof fs.readdirSync
      >);
      jest.spyOn(asInternal(service), 'syncVersion').mockRejectedValue(new Error('db down'));

      await expect(
        service.sync('v2.1.0', [{ certificationType: 'SIS', root: '/root' }]),
      ).rejects.toThrow('db down');
      expect(service.syncState).toBe('failed');
    });
  });

  it('sync should skip when artifact version is missing', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await service.sync(undefined, [{ certificationType: 'SIS', root: '/fake-root' }]);

    expect(warnSpy).toHaveBeenCalledWith('Artifact version not set; skipping catalog sync');
  });

  it('sync should skip a collection whose root does not exist', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    mockedFs.existsSync.mockReturnValue(false);

    const skipped = await service.sync('v2.1.0', [
      { certificationType: 'SIS', root: '/missing-root' },
    ]);

    expect(skipped).toEqual(['SIS']);
    expect(warnSpy).toHaveBeenCalledWith(
      'SIS root not found: /missing-root; skipping catalog sync',
    );
  });

  it('sync should process only version directories sorted', async () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      dirent('v10'),
      dirent('notes', false),
      dirent('v2'),
      dirent('scratch'),
      dirent('v1'),
      dirent('x'),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const syncVersionSpy = jest
      .spyOn(asInternal(service), 'syncVersion')
      .mockResolvedValue(undefined);

    await service.sync('v2.1.0', [{ certificationType: 'SIS', root: '/sis' }]);

    expect(syncVersionSpy).toHaveBeenCalledTimes(3);
    expect(syncVersionSpy).toHaveBeenNthCalledWith(
      1,
      'v2.1.0',
      'SIS',
      'v1',
      path.join('/sis', 'v1'),
    );
    expect(syncVersionSpy).toHaveBeenNthCalledWith(
      2,
      'v2.1.0',
      'SIS',
      'v10',
      path.join('/sis', 'v10'),
    );
    expect(syncVersionSpy).toHaveBeenNthCalledWith(
      3,
      'v2.1.0',
      'SIS',
      'v2',
      path.join('/sis', 'v2'),
    );
  });

  it('syncVersion should skip if version already exists', async () => {
    catalogVersionRepo.findOne.mockResolvedValue({ catalogVersionId: 99 });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();

    await asInternal(service).syncVersion('v2.1.0', 'SIS', 'v4', '/root/v4');

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith('Catalog already synced for SIS v2.1.0/v4, skipping');
  });

  it('syncVersion should deactivate active version of the same type with portable boolean parameter and persist catalog hierarchy', async () => {
    catalogVersionRepo.findOne.mockResolvedValue(null);
    jest.spyOn(asInternal(service), 'parseDomains').mockReturnValue([
      {
        name: 'domain-a',
        displayName: 'Domain A',
        displayOrder: 1,
        scenarios: [
          {
            name: 'scenario-a',
            displayName: 'Scenario A',
            displayOrder: 1,
            pathGroup: null,
            pathChoice: null,
            needs: null,
            provides: null,
            steps: [
              {
                stepName: 'Create record',
                fileName: '01 - Create record.bru',
                displayName: 'Create record',
                seq: 1,
                stepType: 'CREATE',
                isOptional: false,
                pathGroup: null,
                pathChoice: null,
                params: [{ name: 'nameOfInstitution', type: 'input', description: 'Name' }],
              },
            ],
          },
        ],
      },
    ]);

    await asInternal(service).syncVersion('v2.1.0', 'SIS', 'v4', '/root/v4');

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(qb.update).toHaveBeenCalledWith(CatalogVersion);
    expect(qb.set).toHaveBeenCalledWith({ isActive: false });
    expect(qb.where).toHaveBeenCalledWith(
      'dataStandardVersion = :dsv AND certificationType = :certificationType AND isActive = :isActive',
      { dsv: 'v4', certificationType: 'SIS', isActive: true },
    );
    expect(qb.execute).toHaveBeenCalledTimes(1);

    // CatalogVersion, DomainCatalog, ScenarioCatalog, StepCatalog, StepParameterCatalog
    expect(manager.save).toHaveBeenCalledTimes(5);
    expect(manager.create).toHaveBeenCalledWith(
      CatalogVersion,
      expect.objectContaining({
        certificationType: 'SIS',
        artifactVersion: 'v2.1.0',
        dataStandardVersion: 'v4',
        isActive: true,
      }),
    );
    expect(manager.create).toHaveBeenCalledWith(
      StepCatalog,
      expect.objectContaining({ fileName: '01 - Create record.bru' }),
    );
  });

  it('parseDomains should record each step file name', () => {
    // fs read functions are module-mocked above; this test needs the real ones.
    const actualFs = jest.requireActual<typeof fs>('fs');
    mockedFs.existsSync.mockImplementation(actualFs.existsSync);
    mockedFs.readdirSync.mockImplementation(actualFs.readdirSync as typeof fs.readdirSync);
    mockedFs.readFileSync.mockImplementation(actualFs.readFileSync as typeof fs.readFileSync);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-filename-'));
    try {
      const scenarioDir = path.join(root, 'Student', 'Students');
      fs.mkdirSync(scenarioDir, { recursive: true });
      fs.writeFileSync(
        path.join(scenarioDir, '01 - 1st Student is valid.bru'),
        'meta {\n  name: 01 - 1st Student is valid\n  seq: 1\n}\n',
      );

      const [domain] = asInternal(service).parseDomains(root);

      expect(domain.scenarios[0].steps[0]).toMatchObject({
        stepName: '01 - 1st Student is valid',
        fileName: '01 - 1st Student is valid.bru',
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('parseMeta should return null values when folder.bru does not exist', () => {
    mockedFs.existsSync.mockReturnValue(false);

    const result = asInternal(service).parseMeta('/missing/folder.bru');

    expect(result).toEqual({ name: null, seq: null });
  });

  it('parseStepTypeMap should parse docs list by sequence', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readFileSync.mockReturnValue(
      [
        'meta {',
        '  name: Demo',
        '}',
        'docs {',
        '  1. __CREATE__',
        '  2. __UPDATE__',
        '  3. __DELETE__',
        '}',
      ].join('\n'),
    );

    const map = asInternal(service).parseStepTypeMap('/scenario/folder.bru');

    expect(map).toEqual({ 1: 'CREATE', 2: 'UPDATE', 3: 'DELETE' });
  });

  it('extractInputParams should return only ENTER parameters', () => {
    const bru = [
      'params:query {',
      '  localEducationAgencyId: [ENTER LEA ID]',
      '  schoolId: {{school_id}}',
      '  schoolYear: [ENTER school year]',
      '  # comment',
      '}',
    ].join('\n');

    const result = asInternal(service).extractInputParams(bru);

    expect(result).toEqual([
      { name: 'localEducationAgencyId', type: 'input', description: 'LEA ID' },
      { name: 'schoolYear', type: 'input', description: 'school year' },
    ]);
  });

  it('extractContextParams should return context parameters with descriptions', () => {
    const bru = [
      'params:query {',
      '  schoolId: {{school_id}}',
      '  localEducationAgencyId: [ENTER LEA ID]',
      '  sessionId: {{session_id}}',
      '}',
    ].join('\n');

    const result = asInternal(service).extractContextParams(bru);

    expect(result).toEqual([
      {
        name: 'schoolId',
        type: 'context',
        description: 'Resolved from Bruno context variable: school_id',
      },
      {
        name: 'sessionId',
        type: 'context',
        description: 'Resolved from Bruno context variable: session_id',
      },
    ]);
  });

  it('extractInputParams and extractContextParams skip disabled (~) lines', () => {
    const bru = [
      'params:query {',
      '  schoolYear: [ENTER school year]',
      '  ~schoolId: [ENTER_SCHOOL_ID]',
      '  ~sessionId: {{session_id}}',
      '}',
    ].join('\n');

    expect(asInternal(service).extractInputParams(bru)).toEqual([
      { name: 'schoolYear', type: 'input', description: 'school year' },
    ]);
    expect(asInternal(service).extractContextParams(bru)).toEqual([]);
  });

  it('extractReferenceParam should return URL trailing id var for UPDATE/DELETE only', () => {
    const bru = 'url: {{baseUrl}}/schools/{{school_id}}?limit=1';

    const updateResult = asInternal(service).extractReferenceParam(bru, 'UPDATE');
    const deleteResult = asInternal(service).extractReferenceParam(bru, 'DELETE');
    const createResult = asInternal(service).extractReferenceParam(bru, 'CREATE');

    expect(updateResult).toEqual([
      {
        name: 'school_id',
        type: 'reference',
        description:
          'Resource identifier captured from the CREATE step and provided automatically by the App',
      },
    ]);
    expect(deleteResult).toHaveLength(1);
    expect(createResult).toEqual([]);
  });

  it('inferStepType should infer delete/update/create from filename', () => {
    expect(asInternal(service).inferStepType('01-delete-school.bru')).toBe('DELETE');
    expect(asInternal(service).inferStepType('02-update-school.bru')).toBe('UPDATE');
    expect(asInternal(service).inferStepType('03-create-school.bru')).toBe('CREATE');
  });
});
