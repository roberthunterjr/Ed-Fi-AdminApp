import { INTERCEPTORS_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { ParseIntPipe } from '@nestjs/common';
import { SbEnvironmentEdfiTenantInterceptor } from '../app/sb-environment-edfi-tenant.interceptor';
import { AUTHORIZE_KEY } from '../auth/authorization/authorize.decorator';
import { CertificationCatalogController } from './certification-catalog.controller';
import { CertificationSupportInterceptor } from './certification-support.interceptor';

const build = () => {
  const service = {
    findCatalogVersions: jest.fn().mockResolvedValue([
      {
        catalogVersionId: 1,
        artifactVersion: '2.1.0',
        dataStandardVersion: 'v5',
        importedAt: new Date('2026-10-01T00:00:00Z'),
        isActive: true,
      },
    ]),
    findDomainsWithScenarios: jest.fn().mockResolvedValue([
      {
        domainId: 3,
        catalogVersionId: 1,
        name: 'Domain',
        displayName: 'Domain',
        displayOrder: 1,
        isEnabled: true,
        scenarios: [
          {
            scenarioId: 7,
            domainId: 3,
            name: 'Scenario',
            displayName: 'Scenario',
            displayOrder: 1,
            isEnabled: true,
            pathGroup: null,
            pathChoice: null,
            needs: null,
            provides: ['studentUniqueId'],
          },
        ],
      },
    ]),
    findStepsWithParameters: jest.fn().mockResolvedValue([
      {
        stepId: 11,
        scenarioId: 7,
        stepName: 'Step',
        displayName: 'Step',
        stepType: 'CREATE',
        displayOrder: 1,
        isEnabled: true,
        parameters: [{ parameterId: 21, stepId: 11, type: 'input', name: 'p', description: null }],
      },
    ]),
  };
  return { service, controller: new CertificationCatalogController(service as never) };
};

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

describe('CertificationCatalogController', () => {
  it('returns catalog versions without importedAt', async () => {
    const { controller } = build();

    expect(plain(await controller.getCatalogVersions(2, 10))).toEqual([
      { catalogVersionId: 1, artifactVersion: '2.1.0', dataStandardVersion: 'v5', isActive: true },
    ]);
  });

  it('passes catalogVersionId to the service and serializes domains with scenarios', async () => {
    const { controller, service } = build();

    const result = plain(await controller.getScenarios(2, 10, 1));

    expect(service.findDomainsWithScenarios).toHaveBeenCalledWith(1);
    expect(result[0]).not.toHaveProperty('isEnabled');
    expect(result[0].scenarios[0]).toEqual({
      scenarioId: 7,
      domainId: 3,
      name: 'Scenario',
      displayName: 'Scenario',
      displayOrder: 1,
      pathGroup: null,
      pathChoice: null,
      needs: [],
      provides: ['studentUniqueId'],
    });
  });

  it('passes an omitted catalogVersionId through as undefined', async () => {
    const { controller, service } = build();

    await controller.getScenarios(2, 10, undefined);

    expect(service.findDomainsWithScenarios).toHaveBeenCalledWith(undefined);
  });

  it('passes scenarioId to the service and serializes steps with parameters', async () => {
    const { controller, service } = build();

    const result = plain(await controller.getSteps(2, 10, 7));

    expect(service.findStepsWithParameters).toHaveBeenCalledWith(7);
    expect(result[0]).not.toHaveProperty('isEnabled');
    expect(result[0].parameters).toEqual([
      { parameterId: 21, type: 'input', name: 'p', description: null },
    ]);
  });

  it('passes an omitted scenarioId through as undefined', async () => {
    const { controller, service } = build();

    await controller.getSteps(2, 10, undefined);

    expect(service.findStepsWithParameters).toHaveBeenCalledWith(undefined);
  });

  it.each(['getCatalogVersions', 'getScenarios', 'getSteps'] as const)(
    "%s is guarded by certification:read on the team's tenant",
    (handler) => {
      expect(
        Reflect.getMetadata(AUTHORIZE_KEY, CertificationCatalogController.prototype[handler]),
      ).toEqual({
        privilege: 'team.sb-environment.edfi-tenant.ods.certification:read',
        subject: { id: '__filtered__', edfiTenantId: 'edfiTenantId', teamId: 'teamId' },
      });
    },
  );

  it('resolves the environment (unknown -> 404), then refuses unsupported data models', () => {
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, CertificationCatalogController)).toEqual([
      SbEnvironmentEdfiTenantInterceptor,
      CertificationSupportInterceptor,
    ]);
  });

  it.each(['getCatalogVersions', 'getScenarios', 'getSteps'] as const)(
    '%s parses teamId and edfiTenantId as integers',
    (handler) => {
      const args = Object.values(
        Reflect.getMetadata(ROUTE_ARGS_METADATA, CertificationCatalogController, handler) as Record<
          string,
          { data: unknown; pipes: unknown[] }
        >,
      );
      const pipesOf = (name: string) => args.find((arg) => arg.data === name)?.pipes;
      expect(pipesOf('teamId')).toEqual([expect.any(ParseIntPipe)]);
      expect(pipesOf('edfiTenantId')).toEqual([expect.any(ParseIntPipe)]);
    },
  );
});
