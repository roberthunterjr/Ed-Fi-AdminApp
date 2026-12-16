import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import {
  DomainCatalog,
  CatalogVersion,
  ScenarioCatalog,
  StepCatalog,
  StepParameterCatalog,
} from '@edanalytics/models-server';
import { CertModel, isOptionalScenario } from '@edanalytics/models';
import { CertificationCollection } from '../artifact/artifact.service';
import { parseInputParams, parseQueryParams } from '../runner/bru-params';
import { ScenarioConfig, ScenarioConfigError, readScenarioConfig } from './scenario-config';

interface ParsedParam {
  name: string;
  type: string;
  description: string | null;
}

interface ParsedStep {
  stepName: string;
  fileName: string;
  displayName: string | null;
  seq: number;
  stepType: string;
  isOptional: boolean;
  pathGroup: string | null;
  pathChoice: number | null;
  params: ParsedParam[];
}

interface ParsedScenario {
  name: string;
  displayName: string | null;
  displayOrder: number;
  pathGroup: string | null;
  pathChoice: number | null;
  isOptional: boolean;
  needs: ScenarioConfig['needs'] | null;
  provides: string[] | null;
  steps: ParsedStep[];
}

interface ParsedDomain {
  name: string;
  displayName: string | null;
  displayOrder: number;
  scenarios: ParsedScenario[];
}

interface BruMeta {
  name: string | null;
  seq: number | null;
}

export type CatalogSyncState = 'syncing' | 'synced' | 'failed';

@Injectable()
export class CatalogService {
  private readonly logger = new Logger(CatalogService.name);
  private state: CatalogSyncState = 'syncing';

  get syncState(): CatalogSyncState {
    return this.state;
  }

  constructor(
    @InjectRepository(CatalogVersion)
    private readonly catalogVersionRepo: Repository<CatalogVersion>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Scans each versioned subdirectory (e.g. v4/, v5/) of every collection and syncs
   * catalog tables when no matching row exists for (certificationType, artifactVersion, dataStandardVersion).
   * Returns the collections and versions it had to skip, e.g. ['MTSS v5'].
   */
  async sync(
    artifactVersion: string | undefined,
    collections: CertificationCollection[],
  ): Promise<string[]> {
    try {
      const skipped = await this.syncCollections(artifactVersion, collections);
      this.state = 'synced';
      return skipped;
    } catch (error) {
      this.state = 'failed';
      throw error;
    }
  }

  private async syncCollections(
    artifactVersion: string | undefined,
    collections: CertificationCollection[],
  ): Promise<string[]> {
    if (!artifactVersion) {
      this.logger.warn('Artifact version not set; skipping catalog sync');
      return [];
    }

    const skipped: string[] = [];
    for (const { certificationType, root } of collections) {
      if (!fs.existsSync(root)) {
        this.logger.warn(`${certificationType} root not found: ${root}; skipping catalog sync`);
        skipped.push(certificationType);
        continue;
      }

      const versionDirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^v\d+/.test(d.name))
        .map((d) => d.name)
        .sort();

      for (const dataStandardVersion of versionDirs) {
        try {
          await this.syncVersion(
            artifactVersion,
            certificationType,
            dataStandardVersion,
            path.join(root, dataStandardVersion),
          );
        } catch (error) {
          if (!(error instanceof ScenarioConfigError)) throw error;
          this.logger.error(
            `Catalog sync failed for ${certificationType} ${artifactVersion}/${dataStandardVersion}: ${error.message}`,
          );
          skipped.push(`${certificationType} ${dataStandardVersion}`);
        }
      }
    }
    return skipped;
  }

  // ---------------------------------------------------------------------------
  // Private — per-version sync
  // ---------------------------------------------------------------------------

  private async syncVersion(
    artifactVersion: string,
    certificationType: CertModel,
    dataStandardVersion: string,
    versionRoot: string,
  ): Promise<void> {
    const existing = await this.catalogVersionRepo.findOne({
      where: { certificationType, artifactVersion, dataStandardVersion },
    });

    if (existing) {
      this.logger.log(
        `Catalog already synced for ${certificationType} ${artifactVersion}/${dataStandardVersion}, skipping`,
      );
      return;
    }

    this.logger.log(
      `Syncing ${certificationType} catalog for ${artifactVersion}/${dataStandardVersion}...`,
    );
    const domains = this.parseDomains(versionRoot);
    this.warnOnUnmatchedNames(`${certificationType} ${dataStandardVersion}`, domains);

    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .update(CatalogVersion)
        .set({ isActive: false })
        .where(
          'dataStandardVersion = :dsv AND certificationType = :certificationType AND isActive = :isActive',
          {
            dsv: dataStandardVersion,
            certificationType,
            isActive: true,
          },
        )
        .execute();

      const catalogVersion = manager.create(CatalogVersion, {
        certificationType,
        artifactVersion,
        dataStandardVersion,
        importedAt: new Date(),
        isActive: true,
      });
      await manager.save(CatalogVersion, catalogVersion);

      for (const domain of domains) {
        const domainCatalog = manager.create(DomainCatalog, {
          catalogVersionId: catalogVersion.catalogVersionId,
          name: domain.name,
          displayName: domain.displayName,
          displayOrder: domain.displayOrder,
          isEnabled: true,
        });
        await manager.save(DomainCatalog, domainCatalog);

        for (const scenario of domain.scenarios) {
          const scenarioCatalog = manager.create(ScenarioCatalog, {
            domainId: domainCatalog.domainId,
            name: scenario.name,
            displayName: scenario.displayName,
            displayOrder: scenario.displayOrder,
            pathGroup: scenario.pathGroup,
            pathChoice: scenario.pathChoice,
            isOptional: scenario.isOptional,
            needs: scenario.needs,
            provides: scenario.provides,
            isEnabled: true,
          });
          await manager.save(ScenarioCatalog, scenarioCatalog);

          for (const step of scenario.steps) {
            const stepCatalog = manager.create(StepCatalog, {
              scenarioId: scenarioCatalog.scenarioId,
              stepName: step.stepName,
              fileName: step.fileName,
              displayName: step.displayName,
              stepType: step.stepType,
              displayOrder: step.seq,
              isOptional: step.isOptional,
              pathGroup: step.pathGroup,
              pathChoice: step.pathChoice,
              isEnabled: true,
            });
            await manager.save(StepCatalog, stepCatalog);

            for (const param of step.params) {
              await manager.save(
                manager.create(StepParameterCatalog, {
                  stepId: stepCatalog.stepId,
                  type: param.type,
                  name: param.name,
                  description: param.description,
                }),
              );
            }
          }
        }
      }
    });

    this.logger.log(
      `Catalog sync complete for ${certificationType} ${artifactVersion}/${dataStandardVersion}: ${domains.length} domains`,
    );
  }

  // ---------------------------------------------------------------------------
  // Private — Bruno artifact parsing
  // ---------------------------------------------------------------------------

  private parseDomains(versionRoot: string): ParsedDomain[] {
    return fs
      .readdirSync(versionRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .map((domainName, domainIdx) => {
        const meta = this.parseMeta(path.join(versionRoot, domainName, 'folder.bru'));
        return {
          name: domainName,
          displayName: meta.name,
          displayOrder: meta.seq ?? domainIdx + 1,
          scenarios: this.parseScenarios(path.join(versionRoot, domainName)),
        };
      });
  }

  private parseScenarios(domainPath: string): ParsedScenario[] {
    return fs
      .readdirSync(domainPath, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .map((scenarioName, scenarioIdx) => {
        const scenarioPath = path.join(domainPath, scenarioName);
        const meta = this.parseMeta(path.join(scenarioPath, 'folder.bru'));
        const stepTypeMap = this.parseStepTypeMap(path.join(scenarioPath, 'folder.bru'));
        const config = readScenarioConfig(scenarioPath);
        const steps = this.parseSteps(scenarioPath, stepTypeMap, config);
        this.warnOnUnmatchedConfigSteps(scenarioPath, config, steps);
        return {
          name: scenarioName,
          displayName: meta.name,
          displayOrder: meta.seq ?? scenarioIdx + 1,
          pathGroup: config.path?.group ?? null,
          pathChoice: config.path?.choice ?? null,
          isOptional: isOptionalScenario(steps),
          needs: config.needs.length ? config.needs : null,
          provides: config.provides.length ? config.provides : null,
          steps,
        };
      });
  }

  private parseSteps(
    scenarioPath: string,
    stepTypeMap: Record<number, string> | null,
    config: ScenarioConfig,
  ): ParsedStep[] {
    return fs
      .readdirSync(scenarioPath)
      .filter((f) => f.endsWith('.bru') && f !== 'folder.bru')
      .sort()
      .map((stepFile) => {
        const content = fs.readFileSync(path.join(scenarioPath, stepFile), 'utf8');
        const metaName =
          (content.match(/^meta \{[\s\S]*?name:\s*(.+)/m) || [])[1]?.trim() ??
          path.basename(stepFile, '.bru');
        const seq = parseInt((content.match(/seq:\s*(\d+)/) || [])[1] ?? '0', 10);
        const stepType = stepTypeMap?.[seq] ?? this.inferStepType(stepFile);
        return {
          stepName: metaName,
          displayName: metaName,
          fileName: stepFile,
          seq,
          stepType,
          isOptional: config.steps[stepFile]?.optional ?? false,
          pathGroup: config.steps[stepFile]?.path?.group ?? null,
          pathChoice: config.steps[stepFile]?.path?.choice ?? null,
          params: this.extractParams(content, stepType),
        };
      });
  }

  private warnOnUnmatchedConfigSteps(
    scenarioPath: string,
    config: ScenarioConfig,
    steps: ParsedStep[],
  ): void {
    const fileNames = new Set(steps.map((step) => step.fileName));
    for (const configured of Object.keys(config.steps)) {
      if (!fileNames.has(configured)) {
        this.logger.warn(
          `scenario.config.json in ${scenarioPath} references unknown step: ${configured}`,
        );
      }
    }
  }

  // A need or step path that matches nothing is ignored, so its step would run without waiting.
  private warnOnUnmatchedNames(catalog: string, domains: ParsedDomain[]): void {
    const scenarios = domains.flatMap((domain) => domain.scenarios);
    const names = new Set(scenarios.map((scenario) => scenario.name));
    const pathGroups = new Set(scenarios.flatMap((scenario) => scenario.pathGroup ?? []));
    for (const scenario of scenarios) {
      for (const need of scenario.needs ?? []) {
        if (!names.has(need.scenario)) {
          this.logger.warn(
            `${catalog}: scenario "${scenario.name}" needs unknown scenario "${need.scenario}"`,
          );
        }
      }
      for (const step of scenario.steps) {
        if (step.pathGroup !== null && !pathGroups.has(step.pathGroup)) {
          this.logger.warn(
            `${catalog}: step "${step.fileName}" of scenario "${scenario.name}" is on path group "${step.pathGroup}", which no scenario declares`,
          );
        }
      }
    }
  }

  private parseMeta(folderBruPath: string): BruMeta {
    if (!fs.existsSync(folderBruPath)) return { name: null, seq: null };
    try {
      const content = fs.readFileSync(folderBruPath, 'utf8');
      const nameMatch = content.match(/^meta \{[\s\S]*?\bname:\s*(.+)/m);
      const seqMatch = content.match(/^meta \{[\s\S]*?\bseq:\s*(\d+)/m);
      return {
        name: nameMatch?.[1]?.trim() ?? null,
        seq: seqMatch ? parseInt(seqMatch[1], 10) : null,
      };
    } catch {
      return { name: null, seq: null };
    }
  }

  private parseStepTypeMap(folderBruPath: string): Record<number, string> | null {
    if (!fs.existsSync(folderBruPath)) return null;
    const content = fs.readFileSync(folderBruPath, 'utf8');
    const docsMatch = content.match(/^docs \{([\s\S]*?)\n\}/m);
    if (!docsMatch) return null;
    const map: Record<number, string> = {};
    for (const [, seq, type] of docsMatch[1].matchAll(
      /^\s*(\d+)\.\s*__(CREATE|UPDATE|DELETE)__/gm,
    )) {
      map[parseInt(seq, 10)] = type;
    }
    return Object.keys(map).length > 0 ? map : null;
  }

  private inferStepType(fileName: string): string {
    const lower = fileName.toLowerCase();
    if (lower.includes('delete')) return 'DELETE';
    if (lower.includes('update')) return 'UPDATE';
    return 'CREATE';
  }

  private extractParams(bruContent: string, stepType: string): ParsedParam[] {
    return [
      ...this.extractInputParams(bruContent),
      ...this.extractContextParams(bruContent),
      ...this.extractReferenceParam(bruContent, stepType),
    ];
  }

  /**
   * `input` params — lines in `params:query` with `[ENTER ...]` values.
   * These are filled in directly by the user.
   */
  private extractInputParams(bruContent: string): ParsedParam[] {
    return parseInputParams(bruContent).map(({ name, description }) => ({
      name,
      type: 'input',
      description,
    }));
  }

  /**
   * `context` params — lines in `params:query` with `{{var}}` values.
   * Bruno cannot encode these directly, so a pre-request script resolves them
   * from a prior step result and injects the encoded value.
   */
  private extractContextParams(bruContent: string): ParsedParam[] {
    return parseQueryParams(bruContent)
      .filter(({ value }) => value.startsWith('{{'))
      .map(({ name, value }) => ({
        name,
        type: 'context',
        description: `Resolved from Bruno context variable: ${value.replace(/^\{\{|\}\}$/g, '').trim()}`,
      }));
  }

  /**
   * `reference` param — applies only to UPDATE and DELETE steps.
   * The URL always ends with `{{id}}` to target an existing record.
   * That id was captured by the App from the CREATE step and is provided
   * automatically — the user never has to enter it manually.
   *
   * Strategy: split the URL path by "/" and take the last segment.
   * If it matches `{{varName}}`, that variable is the reference param.
   */
  private extractReferenceParam(bruContent: string, stepType: string): ParsedParam[] {
    if (stepType !== 'UPDATE' && stepType !== 'DELETE') return [];

    const urlMatch = bruContent.match(/^\s*url:\s*(.+)/m);
    if (!urlMatch) return [];

    // Strip query string before splitting on "/"
    const urlPath = urlMatch[1].trim().split('?')[0];
    const lastSegment = urlPath.split('/').pop()?.trim() ?? '';

    const varMatch = lastSegment.match(/^\{\{(.+?)\}\}$/);
    if (!varMatch) return [];

    return [
      {
        name: varMatch[1],
        type: 'reference',
        description: `Resource identifier captured from the CREATE step and provided automatically by the App`,
      },
    ];
  }
}
