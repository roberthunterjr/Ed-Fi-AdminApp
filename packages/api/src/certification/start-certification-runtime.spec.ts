import { INestApplication, Logger } from '@nestjs/common';
import { ArtifactService } from './artifact/artifact.service';
import { CatalogService } from './catalog/catalog.service';
import { startCertificationRuntime } from './start-certification-runtime';

describe('startCertificationRuntime', () => {
  const collections = [{ certificationType: 'SIS', root: '/runtime/SIS' }];
  let artifactService: {
    ensureRuntimeReady: jest.Mock;
    isRunTimeReady: boolean;
    currentRef: string;
    collections: typeof collections;
  };
  let catalogService: { sync: jest.Mock };
  let app: INestApplication;
  let get: jest.Mock;

  beforeEach(() => {
    artifactService = {
      ensureRuntimeReady: jest.fn().mockResolvedValue(undefined),
      isRunTimeReady: true,
      currentRef: 'v2.2.0',
      collections,
    };
    catalogService = { sync: jest.fn().mockResolvedValue([]) };
    get = jest.fn((token: unknown) =>
      token === ArtifactService
        ? artifactService
        : token === CatalogService
          ? catalogService
          : undefined,
    );
    app = { get } as unknown as INestApplication;
  });

  afterEach(() => {
    delete process.env.CERT_ENABLED;
    jest.restoreAllMocks();
  });

  it('starts the runtime even when CERT_ENABLED is still set to false', async () => {
    process.env.CERT_ENABLED = 'false';

    await startCertificationRuntime(app);

    expect(artifactService.ensureRuntimeReady).toHaveBeenCalled();
  });

  it('syncs the catalog when the runtime is ready', async () => {
    await startCertificationRuntime(app);

    expect(catalogService.sync).toHaveBeenCalledWith('v2.2.0', collections);
  });

  it('skips catalog sync when the runtime is not ready', async () => {
    artifactService.isRunTimeReady = false;

    await startCertificationRuntime(app);

    expect(catalogService.sync).not.toHaveBeenCalled();
  });

  it('never rejects when runtime setup throws', async () => {
    artifactService.ensureRuntimeReady.mockRejectedValue(new Error('x'));

    await expect(startCertificationRuntime(app)).resolves.toBeUndefined();
  });

  it('tells operators a restart retries after a failure', async () => {
    const error = jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
    artifactService.ensureRuntimeReady.mockRejectedValue(new Error('x'));

    await startCertificationRuntime(app);

    expect(error).toHaveBeenCalledWith(expect.stringContaining('503 until the API is restarted'));
  });

  it('tells operators a restart retries when the runtime is not ready', async () => {
    const warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    artifactService.isRunTimeReady = false;

    await startCertificationRuntime(app);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('503 until the API is restarted'));
  });
});
