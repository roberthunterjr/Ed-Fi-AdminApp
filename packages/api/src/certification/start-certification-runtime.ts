import { INestApplication, Logger } from '@nestjs/common';
import { ArtifactService } from './artifact/artifact.service';
import { CatalogService } from './catalog/catalog.service';

export async function startCertificationRuntime(app: INestApplication): Promise<void> {
  try {
    const artifactService = app.get(ArtifactService, { strict: false });
    await artifactService.ensureRuntimeReady();
    if (!artifactService.isRunTimeReady) {
      Logger.warn(
        'Certification runtime is not ready; skipping catalog sync. Certification runs return 503 until the API is restarted.',
      );
      return;
    }
    Logger.log('Certification runtime ensured');

    const catalogService = app.get(CatalogService, { strict: false });
    const skipped = await catalogService.sync(
      artifactService.currentRef,
      artifactService.collections,
    );
    if (skipped.length === 0) {
      Logger.log('Certification catalog sync complete');
    } else {
      Logger.warn(`Certification catalog sync complete, skipped: ${skipped.join(', ')}`);
    }
  } catch (err) {
    const details = err instanceof Error ? (err.stack ?? err.message) : String(err);
    Logger.error(
      `Certification runtime failed; certification runs return 503 until the API is restarted: ${details}`,
    );
  }
}
