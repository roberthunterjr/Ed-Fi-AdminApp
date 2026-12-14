import { ForbiddenException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CAPTURE_VARS_FILE, RESTORE_VARS_FILE } from './bridge-requests';
import {
  assertSafeSegment,
  buildRunEnvironment,
  createRunWorkspace,
  readStepInputNames,
  resolveInside,
} from './run-workspace';

const STEP_FILE = '01 - 1st Student is valid.bru';
const STEP_BRU = [
  'get {',
  '  url: {{resourceBaseUrl}}/ed-fi/students?studentUniqueId=[ENTER FIRST STUDENT UNIQUE ID]',
  '}',
  'params:query {',
  '  studentUniqueId: [ENTER FIRST STUDENT UNIQUE ID]',
  '}',
  '',
].join('\n');

const makeCollectionRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-root-'));
  for (const file of ['bruno.json', 'collection.bru', 'utils.js', 'logging.js']) {
    fs.writeFileSync(path.join(root, file), `// ${file}\n`);
  }
  const scenarioDir = path.join(root, 'v5', 'Student', 'Students');
  fs.mkdirSync(scenarioDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'v5', 'folder.bru'), 'meta {}\n');
  fs.writeFileSync(path.join(root, 'v5', 'Student', 'folder.bru'), 'meta {}\n');
  fs.writeFileSync(path.join(scenarioDir, 'folder.bru'), 'meta {}\n');
  fs.writeFileSync(path.join(scenarioDir, STEP_FILE), STEP_BRU);
  return root;
};

const TRAVERSAL_SEGMENTS = [
  '..',
  '../',
  '..\\',
  '%2e%2e',
  '%2E%2e',
  '%2E%2E%2F',
  '..%5C',
  'a%2Fb',
  '%00',
  '%',
  'C:',
  'a:b',
  'a%3Ab',
];

const baseOptions = (collectionRoot: string) => ({
  collectionRoot,
  stepSegments: ['v5', 'Student', 'Students', STEP_FILE],
  inputs: { studentUniqueId: '604822' },
  resourceBaseUrl: 'https://ods.example.org/tenant1/data/v3',
  oauthUrl: 'https://ods.example.org/tenant1/oauth/token',
  tokenExpiresAt: 1790000000,
  restoredVars: { firstStudentUniqueId: 'abc123' },
});

describe('createRunWorkspace', () => {
  let collectionRoot: string;

  beforeEach(() => {
    collectionRoot = makeCollectionRoot();
  });

  afterEach(() => {
    fs.rmSync(collectionRoot, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('builds a self-contained collection with the substituted step and bridge requests', async () => {
    const workspace = await createRunWorkspace(baseOptions(collectionRoot));
    try {
      const read = (...p: string[]) => fs.readFileSync(path.join(workspace.dir, ...p), 'utf8');
      expect(workspace.stepPath).toBe(`v5/Student/Students/${STEP_FILE}`);
      expect(read('utils.js')).toBe('// utils.js\n');
      expect(read('v5', 'Student', 'Students', 'folder.bru')).toBe('meta {}\n');
      expect(read('v5', 'Student', 'Students', STEP_FILE)).toContain('studentUniqueId=604822');
      expect(read(...RESTORE_VARS_FILE.split('/'))).toContain('bru.runner.iterationData.get()');
      expect(read(...CAPTURE_VARS_FILE.split('/'))).toContain('bru.getAllVars()');
      expect(JSON.parse(read('vars.json'))).toEqual([{ firstStudentUniqueId: 'abc123' }]);
      expect(read('environments', 'run.bru')).toBe(
        buildRunEnvironment(baseOptions(collectionRoot)),
      );
      expect(workspace.reportPath).toBe(path.join(workspace.dir, 'report.json'));
    } finally {
      await workspace.dispose();
    }
    expect(fs.existsSync(workspace.dir)).toBe(false);
  });

  it('references the token through the process env and never writes it', () => {
    const env = buildRunEnvironment(baseOptions(collectionRoot));
    expect(env).toContain('edFiCertToken: {{process.env.EDFI_CERT_TOKEN}}');
    expect(env).toContain('edFiCertTokenExpiration: 1790000000');
    expect(env).toContain('resourceBaseUrl: https://ods.example.org/tenant1/data/v3');
  });

  it.each([['..'], ['a/b'], ['a\\b'], [''], ['.'], ['a\0b'], ['../$(touch canary)']])(
    'rejects unsafe path segment %j',
    (segment) => {
      expect(() => assertSafeSegment(segment)).toThrow(ForbiddenException);
      expect(() => assertSafeSegment(segment)).toThrow('Unsafe certification path segment');
    },
  );

  it.each(TRAVERSAL_SEGMENTS)('rejects traversal segment %j', (segment) => {
    expect(() => assertSafeSegment(segment)).toThrow(ForbiddenException);
    expect(() => assertSafeSegment(segment)).toThrow('Unsafe certification path segment');
  });

  it('accepts a step name with spaces and no escapes', () => {
    expect(() => assertSafeSegment(STEP_FILE)).not.toThrow();
  });

  it('rejects a step path that escapes the collection root', async () => {
    await expect(
      createRunWorkspace({
        ...baseOptions(collectionRoot),
        stepSegments: ['v5', '..', '..', 'x.bru'],
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each(TRAVERSAL_SEGMENTS)(
    'rejects step segment %j before creating a workspace',
    async (segment) => {
      const mkdtemp = jest.spyOn(fs.promises, 'mkdtemp');
      await expect(
        createRunWorkspace({
          ...baseOptions(collectionRoot),
          stepSegments: ['v5', segment, 'Students', STEP_FILE],
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(mkdtemp).not.toHaveBeenCalled();
    },
  );

  it.each(['https://h/x}\nscript {', 'javascript:alert(1)', 'not a url'])(
    'rejects an unsafe URL for the env file: %j',
    async (resourceBaseUrl) => {
      await expect(
        createRunWorkspace({ ...baseOptions(collectionRoot), resourceBaseUrl }),
      ).rejects.toThrow('Unsafe URL');
    },
  );

  it('resolves every destination inside the workspace', async () => {
    const mkdtemp = jest.spyOn(fs.promises, 'mkdtemp');
    const mkdir = jest.spyOn(fs.promises, 'mkdir');
    const copyFile = jest.spyOn(fs.promises, 'copyFile');
    const writeFile = jest.spyOn(fs.promises, 'writeFile');
    const workspace = await createRunWorkspace(baseOptions(collectionRoot));
    try {
      const dir = path.resolve(await mkdtemp.mock.results[0].value);
      const destinations = [
        ...mkdir.mock.calls.map(([target]) => target),
        ...copyFile.mock.calls.map(([, target]) => target),
        ...writeFile.mock.calls.map(([target]) => target),
      ].map((target) => path.resolve(String(target)));
      expect(destinations.length).toBeGreaterThan(0);
      for (const destination of destinations) {
        expect(destination.startsWith(dir + path.sep)).toBe(true);
      }
    } finally {
      await workspace.dispose();
    }
  });

  it('removes the workspace when building it fails', async () => {
    fs.rmSync(path.join(collectionRoot, 'utils.js'));
    const mkdtemp = jest.spyOn(fs.promises, 'mkdtemp');
    await expect(createRunWorkspace(baseOptions(collectionRoot))).rejects.toThrow();
    const created = await mkdtemp.mock.results[0].value;
    expect(fs.existsSync(created)).toBe(false);
  });

  it('keeps the original build error when cleanup also fails', async () => {
    fs.rmSync(path.join(collectionRoot, 'utils.js'));
    const mkdtemp = jest.spyOn(fs.promises, 'mkdtemp');
    jest.spyOn(fs.promises, 'rm').mockRejectedValue(new Error('EBUSY: cleanup failed'));
    await expect(createRunWorkspace(baseOptions(collectionRoot))).rejects.toThrow(/utils\.js/);
    jest.restoreAllMocks();
    fs.rmSync(await mkdtemp.mock.results[0].value, { recursive: true, force: true });
  });

  it('retries removal so a briefly locked file does not leave the workspace behind', async () => {
    const rm = jest.spyOn(fs.promises, 'rm');
    const workspace = await createRunWorkspace(baseOptions(collectionRoot));
    await workspace.dispose();
    expect(rm).toHaveBeenCalledWith(workspace.dir, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  });
});

describe('readStepInputNames', () => {
  let collectionRoot: string;

  beforeEach(() => {
    collectionRoot = makeCollectionRoot();
  });

  afterEach(() => {
    fs.rmSync(collectionRoot, { recursive: true, force: true });
  });

  it('returns the enabled [ENTER ...] input names of the step file', async () => {
    const file = path.join(collectionRoot, 'v5', 'Student', 'Students', STEP_FILE);
    fs.writeFileSync(
      file,
      [
        'params:query {',
        '  studentUniqueId: [ENTER FIRST STUDENT UNIQUE ID]',
        '  ~schoolId: [ENTER_SCHOOL_ID]',
        '}',
        '',
      ].join('\n'),
    );
    await expect(
      readStepInputNames(collectionRoot, ['v5', 'Student', 'Students', STEP_FILE]),
    ).resolves.toEqual(['studentUniqueId']);
  });

  it('rejects a step path that escapes the collection root', async () => {
    await expect(readStepInputNames(collectionRoot, ['v5', '..', '..', 'x.bru'])).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(TRAVERSAL_SEGMENTS)('rejects step segment %j', async (segment) => {
    await expect(
      readStepInputNames(collectionRoot, ['v5', segment, 'Students', STEP_FILE]),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('resolveInside', () => {
  const root = path.join(os.tmpdir(), 'cert-root');

  it('rejects the root itself', () => {
    expect(() => resolveInside(root, [])).toThrow(ForbiddenException);
    expect(() => resolveInside(root, [])).toThrow('escapes the collection root');
  });

  it('returns the absolute path inside the root', () => {
    expect(resolveInside(root, ['v5', 'a.bru'])).toBe(path.resolve(root, 'v5', 'a.bru'));
  });
});
