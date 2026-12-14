import 'reflect-metadata';
import {
  toCertificationDomainDto,
  toCertificationCatalogVersionDto,
  toCertificationStepDto,
} from './certification-catalog.dto';

describe('toCertificationCatalogVersionDto', () => {
  it('drops importedAt and keeps the version fields', () => {
    const dto = toCertificationCatalogVersionDto({
      catalogVersionId: 1,
      artifactVersion: '2.1.0',
      dataStandardVersion: 'v5',
      certificationType: 'MTSS',
      importedAt: new Date('2026-10-01T00:00:00Z'),
      isActive: true,
    } as never);
    expect(dto).toEqual({
      catalogVersionId: 1,
      artifactVersion: '2.1.0',
      dataStandardVersion: 'v5',
      certificationType: 'MTSS',
      isActive: true,
    });
  });
});

describe('toCertificationDomainDto', () => {
  it('keeps nested scenarios and drops isEnabled', () => {
    const dto = toCertificationDomainDto({
      domainId: 3,
      catalogVersionId: 1,
      name: 'StudentEnrollment',
      displayName: 'Student Enrollment',
      displayOrder: 1,
      isEnabled: true,
      scenarios: [
        {
          scenarioId: 7,
          domainId: 3,
          name: '01-FirstStudent',
          displayName: '01 - 1st Student is valid',
          displayOrder: 1,
          isEnabled: true,
          pathGroup: 'enrollment',
          pathChoice: 2,
          needs: [{ scenario: '00-Base', vars: ['studentUniqueId'] }],
          provides: null,
        },
      ],
    } as never);
    expect(JSON.parse(JSON.stringify(dto))).toEqual({
      domainId: 3,
      catalogVersionId: 1,
      name: 'StudentEnrollment',
      displayName: 'Student Enrollment',
      displayOrder: 1,
      scenarios: [
        {
          scenarioId: 7,
          domainId: 3,
          name: '01-FirstStudent',
          displayName: '01 - 1st Student is valid',
          displayOrder: 1,
          pathGroup: 'enrollment',
          pathChoice: 2,
          needs: [{ scenario: '00-Base', vars: ['studentUniqueId'] }],
          provides: [],
        },
      ],
    });
  });

  it('maps null needs and provides to empty arrays and keeps null path fields', () => {
    const dto = toCertificationDomainDto({
      domainId: 3,
      catalogVersionId: 1,
      name: 'D',
      displayName: null,
      displayOrder: 1,
      scenarios: [
        {
          scenarioId: 7,
          domainId: 3,
          name: 's',
          displayName: null,
          displayOrder: 1,
          pathGroup: null,
          pathChoice: null,
          needs: null,
          provides: null,
        },
      ],
    } as never);
    expect(dto.scenarios[0]).toMatchObject({
      pathGroup: null,
      pathChoice: null,
      needs: [],
      provides: [],
    });
  });
});

describe('toCertificationStepDto', () => {
  it('keeps nested parameters and drops isEnabled and stepId on parameters', () => {
    const dto = toCertificationStepDto({
      stepId: 11,
      scenarioId: 7,
      stepName: 'Create Student',
      displayName: 'Create Student',
      stepType: 'CREATE',
      displayOrder: 1,
      isEnabled: true,
      isOptional: true,
      pathGroup: 'g',
      pathChoice: 1,
      parameters: [
        { parameterId: 21, stepId: 11, type: 'input', name: 'studentUniqueId', description: null },
      ],
    } as never);
    expect(JSON.parse(JSON.stringify(dto))).toEqual({
      stepId: 11,
      scenarioId: 7,
      stepName: 'Create Student',
      displayName: 'Create Student',
      stepType: 'CREATE',
      displayOrder: 1,
      isOptional: true,
      pathGroup: 'g',
      pathChoice: 1,
      parameters: [{ parameterId: 21, type: 'input', name: 'studentUniqueId', description: null }],
    });
  });
});
