import { Expose, Transform, Type } from 'class-transformer';
import type { CertModel } from './certification-run.dto';
import { makeSerializer } from '../utils/make-serializer';

export type ScenarioNeed = { scenario: string; vars: string[] };

/** Row of GET .../certification/catalog-versions. `importedAt` is intentionally not exposed. */
export class CertificationCatalogVersionDto {
  @Expose()
  catalogVersionId: number;

  @Expose()
  artifactVersion: string;

  @Expose()
  dataStandardVersion: string;

  @Expose()
  certificationType: CertModel;

  @Expose()
  isActive: boolean;
}

export class CertificationScenarioDto {
  @Expose()
  scenarioId: number;

  @Expose()
  domainId: number;

  @Expose()
  name: string;

  @Expose()
  displayName: string | null;

  @Expose()
  displayOrder: number;

  @Expose()
  pathGroup: string | null;

  @Expose()
  pathChoice: number | null;

  @Expose()
  @Transform(({ value }) => value ?? [])
  needs: ScenarioNeed[];

  @Expose()
  @Transform(({ value }) => value ?? [])
  provides: string[];

  @Expose()
  isOptional: boolean;
}

/** Row of GET .../certification/scenarios: a domain with its enabled scenarios. */
export class CertificationDomainDto {
  @Expose()
  domainId: number;

  @Expose()
  catalogVersionId: number;

  @Expose()
  name: string;

  @Expose()
  displayName: string | null;

  @Expose()
  displayOrder: number;

  @Expose()
  @Type(() => CertificationScenarioDto)
  scenarios: CertificationScenarioDto[];
}

export class CertificationStepParameterDto {
  @Expose()
  parameterId: number;

  @Expose()
  type: string;

  @Expose()
  name: string;

  @Expose()
  description: string | null;
}

/** Row of GET .../certification/steps: a step with its parameters. */
export class CertificationStepDto {
  @Expose()
  stepId: number;

  @Expose()
  scenarioId: number;

  @Expose()
  stepName: string;

  @Expose()
  displayName: string | null;

  @Expose()
  stepType: string;

  @Expose()
  displayOrder: number;

  @Expose()
  isOptional: boolean;

  @Expose()
  pathGroup: string | null;

  @Expose()
  pathChoice: number | null;

  @Expose()
  @Type(() => CertificationStepParameterDto)
  parameters: CertificationStepParameterDto[];
}

export const toCertificationCatalogVersionDto = makeSerializer<
  CertificationCatalogVersionDto,
  CertificationCatalogVersionDto
>(CertificationCatalogVersionDto);

export const toCertificationDomainDto = makeSerializer<
  CertificationDomainDto,
  CertificationDomainDto
>(CertificationDomainDto);

export const toCertificationStepDto = makeSerializer<CertificationStepDto, CertificationStepDto>(
  CertificationStepDto,
);
