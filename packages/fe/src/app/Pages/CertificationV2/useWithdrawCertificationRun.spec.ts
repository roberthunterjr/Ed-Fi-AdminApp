import 'reflect-metadata';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api-v2/apiClient';
import { certificationQueryKeys } from './useCertificationCatalog';
import { useWithdrawCertificationRun } from './useWithdrawCertificationRun';

jest.mock('@tanstack/react-query', () => ({
  useMutation: jest.fn(),
  useQueryClient: jest.fn(),
}));
jest.mock('../../api', () => ({ methods: {} }));
jest.mock('../../api-v2/apiClient', () => ({ apiClient: { post: jest.fn() } }));

describe('useWithdrawCertificationRun', () => {
  const invalidateQueries = jest.fn();
  const setQueryData = jest.fn();
  const options = () => (useMutation as jest.Mock).mock.calls[0][0];
  const variables = { teamId: 2, edfiTenantId: 10, runId: 7, reason: 'stuck on old catalog' };

  beforeEach(() => {
    jest.clearAllMocks();
    (useQueryClient as jest.Mock).mockReturnValue({ invalidateQueries, setQueryData });
    useWithdrawCertificationRun();
  });

  it("posts the reason to the run's withdraw under the team's tenant", async () => {
    const withdrawn = { runId: 7, status: 'WITHDRAWN' };
    (apiClient.post as jest.Mock).mockResolvedValue(withdrawn);

    await expect(options().mutationFn(variables)).resolves.toBe(withdrawn);
    expect(apiClient.post).toHaveBeenCalledWith(
      'teams/2/edfi-tenants/10/certification/runs/7/withdraw',
      { reason: 'stuck on old catalog' },
    );
  });

  it('applies the withdrawn run to the cached run and scenario statuses', () => {
    const withdrawn = { runId: 7, status: 'WITHDRAWN', canExecuteSteps: false };
    options().onSuccess(withdrawn, variables);

    const update = (key: readonly unknown[]) =>
      setQueryData.mock.calls.find(
        ([calledKey]) => JSON.stringify(calledKey) === JSON.stringify(key),
      )?.[1];

    expect(update(certificationQueryKeys.run(2, 7))).toBe(withdrawn);
    const applyToStatuses = update(certificationQueryKeys.scenarioStatuses(2, 7));
    const scenarios = [{ scenarioId: 1, status: 'completed' }];
    expect(
      applyToStatuses({ run: { runId: 7, status: 'DRAFT', canExecuteSteps: true }, scenarios }),
    ).toEqual({
      run: { runId: 7, status: 'WITHDRAWN', canExecuteSteps: false },
      scenarios,
    });
    expect(applyToStatuses(undefined)).toBeUndefined();
  });

  it.each(['onSuccess', 'onError'] as const)(
    "refreshes the team's certification data %s, so the Request modal sees the slot free",
    (handler) => {
      options()[handler](undefined, variables);
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: certificationQueryKeys.all(2),
      });
    },
  );
});
