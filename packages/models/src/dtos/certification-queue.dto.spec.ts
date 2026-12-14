import 'reflect-metadata';
import { instanceToPlain } from 'class-transformer';
import { toCertificationQueueListDto } from './certification-queue.dto';

describe('toCertificationQueueListDto', () => {
  it('keeps the rows, scenario counts and total once class-transformer strips unexposed fields', () => {
    const list = {
      rows: [
        {
          runId: 1,
          teamName: 'Team A',
          sbEnvironmentName: 'env',
          edfiTenantName: 'tenant',
          dataStore: 'ods',
          certificationModel: 'SIS',
          status: 'IN_REVIEW',
          statusChangedAt: '2026-11-13T10:00:00.000Z',
          submittedAt: '2026-11-12T10:00:00.000Z',
          updatedAt: '2026-11-13T11:00:00.000Z',
          scenariosSucceeded: 40,
          scenariosTotal: 45,
        },
      ],
      total: 1,
    };
    const plain = instanceToPlain(toCertificationQueueListDto(list as never), {
      excludeExtraneousValues: true,
    });
    expect(plain).toEqual(list);
  });
});
