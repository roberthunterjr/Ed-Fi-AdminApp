import 'reflect-metadata';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CertificationReviewDto, CertReviewDecision } from '@edanalytics/models';
import { authorize, usePrivilegeCacheForConfig } from '../../helpers';
import { CertificationReviewPage } from './CertificationReviewPage';
import { useCertificationReview } from './useCertificationReview';

const mockNavigate = jest.fn();
let mockParams: { runId?: string } = { runId: '7' };
let mockSearch = '';
const mockSetSearchParams = jest.fn();
jest.mock('react-router', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => mockParams,
  // Holds the query string in component state, as the router does, so a filter change re-renders.
  useSearchParams: () => {
    const { useState } = require('react');
    const [params, setParams] = useState(() => new URLSearchParams(mockSearch));
    return [
      params,
      (next: Record<string, string>, options?: unknown) => {
        mockSetSearchParams(next, options);
        setParams(new URLSearchParams(next));
      },
    ];
  },
}));

const mockRemoveQueries = jest.fn();
// One client for every render, as the real QueryClientProvider gives.
const mockQueryClient = { removeQueries: mockRemoveQueries };
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mockQueryClient,
}));

jest.mock('@edanalytics/common-ui', () => ({
  PageTemplate: ({ title, children }: { title?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

jest.mock('../../helpers', () => ({
  authorize: jest.fn(),
  usePrivilegeCacheForConfig: jest.fn(),
  useNavContext: jest.fn(),
}));

const mockSource = { url: jest.fn(), queryKey: jest.fn() };
jest.mock('./useCertificationReview', () => ({
  useCertificationReview: jest.fn(),
  reviewSnapshotSource: jest.fn(() => mockSource),
  certificationReviewQueryKeys: { review: (runId: number) => ['certification', 'review', runId] },
}));

jest.mock('../CertificationV2/useCertificationStepSnapshot', () => ({
  useCertificationStepSnapshot: jest.fn(() => ({
    snapshot: undefined,
    isPending: false,
    isError: false,
  })),
}));

jest.mock('../CertificationV2/useCertificationRun', () => ({
  toRunId: (value: string | undefined) => Number(value) || undefined,
}));

// The modal has its own spec; here it only shows which decision is open and reports one.
jest.mock('./CertificationReviewDecisionModal', () => ({
  CertificationReviewDecisionModal: ({
    runId,
    decision,
    onDecided,
  }: {
    runId: number;
    decision: CertReviewDecision | null;
    onDecided: (decision: CertReviewDecision) => void;
  }) =>
    decision ? (
      <div data-testid="decision-modal" data-run={runId} data-decision={decision}>
        <button type="button" onClick={() => onDecided(decision)}>
          Confirm decision
        </button>
      </div>
    ) : null,
}));

const mockAuthorize = authorize as jest.Mock;
const mockCache = usePrivilegeCacheForConfig as jest.Mock;
const mockReview = useCertificationReview as jest.Mock;
const mockRefetch = jest.fn();

const review = (
  run: Partial<CertificationReviewDto['run']> = {},
  scenarios?: CertificationReviewDto['scenarios'],
): CertificationReviewDto => ({
  run: {
    runId: 7,
    teamName: 'Team A',
    environmentName: 'Env 1',
    tenantName: 'tenant1',
    dataStoreName: 'Ods One',
    certificationModel: 'SIS',
    status: 'IN_REVIEW',
    submittedAt: '2026-11-12T10:00:00.000Z',
    dataStandardVersion: '5.2.0',
    canDecide: true,
    ...run,
  },
  scenarios: scenarios ?? [
    {
      scenarioId: 1,
      domainName: 'Enrollment',
      name: 'Enroll a student',
      pathGroup: null,
      pathChoice: null,
      isOptional: false,
      status: 'completed',
      steps: [
        {
          stepId: 5,
          name: 'Create the student',
          isOptional: false,
          pathGroup: null,
          pathChoice: null,
          result: {
            stepId: 5,
            status: 'failed',
            ranAt: '2026-11-11T09:00:00.000Z',
            inputs: {},
            responseStatus: 404,
            errors: [
              { kind: 'exception', field: null, expected: null, observed: null, message: 'Boom' },
            ],
          },
        },
        {
          stepId: 6,
          name: 'Never ran',
          isOptional: false,
          pathGroup: null,
          pathChoice: null,
          result: null,
        },
      ],
    },
    {
      scenarioId: 2,
      domainName: 'Staff',
      name: 'Hire a teacher',
      pathGroup: null,
      pathChoice: null,
      isOptional: false,
      status: null,
      steps: [],
    },
  ],
});

const setup = (
  data: CertificationReviewDto | undefined,
  { canReview = true, cacheLoading = false, error = null as unknown } = {},
) => {
  mockCache.mockReturnValue([{ isLoading: cacheLoading }]);
  mockAuthorize.mockReturnValue(canReview);
  mockReview.mockReturnValue({
    data,
    error,
    isLoading: data === undefined && !error,
    refetch: mockRefetch,
  });
};

const quiet = (fn: () => void) => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    fn();
  } finally {
    spy.mockRestore();
  }
};

const fact = (label: string) =>
  within(screen.getByRole('group', { name: 'Certification run' }))
    .getByText(label)
    .closest('div')?.textContent;

describe('CertificationReviewPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { runId: '7' };
    mockSearch = '';
  });

  it('shows a spinner while the privilege cache loads', () => {
    setup(undefined, { canReview: false, cacheLoading: true });
    render(<CertificationReviewPage />);
    expect(screen.getByText('Loading...')).toBeTruthy();
  });

  it('throws "Not allowed" without certification:review', () => {
    setup(review(), { canReview: false });
    quiet(() => expect(() => render(<CertificationReviewPage />)).toThrow('Not allowed'));
    expect(mockCache).toHaveBeenCalledWith({
      privilege: 'certification:review',
      subject: { id: '__filtered__' },
    });
    expect(mockReview).toHaveBeenCalledWith(7, false);
  });

  it('rethrows a failed privilege cache request', () => {
    setup(undefined, { canReview: false });
    mockCache.mockReturnValue([{ isLoading: false, error: new Error('Auth cache failed') }]);
    quiet(() => expect(() => render(<CertificationReviewPage />)).toThrow('Auth cache failed'));
  });

  it('rethrows a failed review request', () => {
    setup(undefined, { error: new Error('Request failed with status code 404') });
    quiet(() =>
      expect(() => render(<CertificationReviewPage />)).toThrow(
        'Request failed with status code 404',
      ),
    );
  });

  it('shows a spinner while the review loads', () => {
    setup(undefined);
    render(<CertificationReviewPage />);
    expect(screen.getByText('Loading...')).toBeTruthy();
  });

  it('renders the title and the header fields', () => {
    setup(review());
    render(<CertificationReviewPage />);

    expect(screen.getByRole('heading', { name: 'Review certification run' })).toBeTruthy();
    expect(fact('Team')).toContain('Team A');
    expect(fact('Environment / Tenant')).toContain('Env 1 / tenant1');
    expect(fact('Data store')).toContain('Ods One');
    expect(fact('Certification Model')).toContain('SIS');
    expect(fact('Status')).toContain('In review');
    expect(fact('Sent')).toContain(new Date('2026-11-12T10:00:00.000Z').toLocaleString());
  });

  it('shows "—" for a run without a team, a data store or a sent date', () => {
    setup(review({ teamName: null, dataStoreName: null, submittedAt: null }));
    render(<CertificationReviewPage />);

    expect(fact('Team')).toBe('Team—');
    expect(fact('Data store')).toBe('Data store—');
    expect(fact('Sent')).toBe('Sent—');
  });

  it('has no Run button and no credentials form', () => {
    setup(review());
    render(<CertificationReviewPage />);

    expect(screen.queryByRole('button', { name: /^(Run|Execute)/ })).toBeNull();
    expect(screen.queryByText(/Client ID|Client secret|Authenticate/i)).toBeNull();
  });

  it('lists the scenarios in a table with tasks verified and a Passed status', () => {
    setup(review());
    render(<CertificationReviewPage />);

    const table = screen.getByRole('table', { name: 'Scenarios' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Domain', 'Scenario', 'Tasks verified', 'Status', 'Action']);
    const enroll = within(table).getByText('Enroll a student').closest('tr') as HTMLElement;
    expect(within(enroll).getByText('Enrollment')).toBeTruthy();
    expect(within(enroll).getByText('0 of 2')).toBeTruthy();
    expect(within(enroll).getByText('Passed')).toBeTruthy();
    const hire = within(table).getByText('Hire a teacher').closest('tr') as HTMLElement;
    expect(within(hire).getByText('0 of 0')).toBeTruthy();
    expect(within(hire).getByText('Not executed')).toBeTruthy();
    expect(screen.queryByText('Successful')).toBeNull();
  });

  it('labels the untaken path "Not required" and counts only required steps', () => {
    const step = (stepId: number, passed: boolean, flags = {}) => ({
      stepId,
      name: `Step ${stepId}`,
      isOptional: false,
      pathGroup: null,
      pathChoice: null,
      ...flags,
      result: passed
        ? {
            stepId,
            status: 'success' as const,
            ranAt: '2026-11-11T09:00:00.000Z',
            inputs: {},
            responseStatus: 200,
            errors: [],
          }
        : null,
    });
    const onPath = (pathChoice: number) => ({ pathGroup: 'staff-delivery', pathChoice });
    const scenario = (scenarioId: number, name: string, fields = {}) => ({
      scenarioId,
      domainName: 'Intervention',
      name,
      pathGroup: null,
      pathChoice: null,
      isOptional: false,
      status: null,
      steps: [],
      ...fields,
    });
    setup(
      review({}, [
        scenario(5, 'Staff PATH 1', {
          ...onPath(1),
          status: 'completed',
          steps: [step(1, true)],
        }),
        scenario(6, 'Staff PATH 2', { ...onPath(2), status: 'failed', steps: [step(2, false)] }),
        scenario(7, 'Recovery', {
          status: 'completed',
          steps: [
            step(3, true),
            step(4, false, { isOptional: true }),
            step(5, true, onPath(1)),
            step(6, false, onPath(2)),
          ],
        }),
      ] as CertificationReviewDto['scenarios']),
    );
    render(<CertificationReviewPage />);

    const table = screen.getByRole('table', { name: 'Scenarios' });
    const row = (name: string) => within(table).getByText(name).closest('tr') as HTMLElement;
    expect(within(row('Staff PATH 2')).getByText('Not required')).toBeTruthy();
    expect(within(row('Staff PATH 2')).getByText('—')).toBeTruthy();
    expect(within(row('Staff PATH 1')).getByText('1 of 1')).toBeTruthy();
    expect(within(row('Recovery')).getByText('2 of 2')).toBeTruthy();
  });

  it('marks an optional scenario with an Optional badge', () => {
    const [enroll, hire] = review().scenarios;
    setup(review({}, [enroll, { ...hire, isOptional: true }]));
    render(<CertificationReviewPage />);

    const table = screen.getByRole('table', { name: 'Scenarios' });
    const row = (name: string) => within(table).getByText(name).closest('tr') as HTMLElement;
    expect(within(row('Hire a teacher')).getByText('Optional')).toBeTruthy();
    expect(within(row('Enroll a student')).queryByText('Optional')).toBeNull();
  });

  it('filters the scenarios by domain, and All domains shows them all again', () => {
    setup(review());
    render(<CertificationReviewPage />);
    const filter = screen.getByLabelText('Domain Filter');

    fireEvent.change(filter, { target: { value: 'Staff' } });
    expect(screen.queryByText('Enroll a student')).toBeNull();
    expect(screen.getByText('Hire a teacher')).toBeTruthy();

    fireEvent.change(filter, { target: { value: '' } });
    expect(screen.getByText('Enroll a student')).toBeTruthy();
    expect(screen.getByText('Hire a teacher')).toBeTruthy();
  });

  it('lists the domains in the order the scenarios come', () => {
    setup(review());
    render(<CertificationReviewPage />);
    const options = within(screen.getByLabelText('Domain Filter')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'All domains',
      'Enrollment',
      'Staff',
    ]);
  });

  it('keeps the selected domain when the run refetches', () => {
    setup(review());
    const { rerender } = render(<CertificationReviewPage />);
    fireEvent.change(screen.getByLabelText('Domain Filter'), { target: { value: 'Staff' } });

    setup(review({ status: 'APPROVED', canDecide: false }));
    rerender(<CertificationReviewPage />);

    expect((screen.getByLabelText('Domain Filter') as HTMLSelectElement).value).toBe('Staff');
    expect(screen.queryByText('Enroll a student')).toBeNull();
    expect(screen.getByText('Hire a teacher')).toBeTruthy();
  });

  it('falls back to all domains when the selected domain disappears after a refetch', () => {
    setup(review());
    const { rerender } = render(<CertificationReviewPage />);
    fireEvent.change(screen.getByLabelText('Domain Filter'), { target: { value: 'Staff' } });

    setup(review({}, [review().scenarios[0]]));
    rerender(<CertificationReviewPage />);

    expect((screen.getByLabelText('Domain Filter') as HTMLSelectElement).value).toBe('');
    expect(screen.getByText('Enroll a student')).toBeTruthy();
    expect(screen.queryByText('No scenarios found for the current filters.')).toBeNull();
  });

  it('says so when the run has no scenarios', () => {
    setup(review({}, []));
    render(<CertificationReviewPage />);
    expect(screen.getByText('This run has no scenarios to show.')).toBeTruthy();
  });

  it('keeps the selected domain in the address', () => {
    setup(review());
    render(<CertificationReviewPage />);
    fireEvent.change(screen.getByLabelText('Domain Filter'), { target: { value: 'Staff' } });
    expect(mockSetSearchParams).toHaveBeenLastCalledWith({ domain: 'Staff' }, { replace: true });

    fireEvent.change(screen.getByLabelText('Domain Filter'), { target: { value: '' } });
    expect(mockSetSearchParams).toHaveBeenLastCalledWith({}, { replace: true });
  });

  it('starts filtered by the domain in the address (coming back from a steps page)', () => {
    mockSearch = 'domain=Staff';
    setup(review());
    render(<CertificationReviewPage />);
    expect((screen.getByLabelText('Domain Filter') as HTMLSelectElement).value).toBe('Staff');
    expect(screen.queryByText('Enroll a student')).toBeNull();
    expect(screen.getByText('Hire a teacher')).toBeTruthy();
  });

  it('shows all domains when the domain in the address is not in the run', () => {
    mockSearch = 'domain=Nope';
    setup(review());
    render(<CertificationReviewPage />);
    expect((screen.getByLabelText('Domain Filter') as HTMLSelectElement).value).toBe('');
    expect(screen.getByText('Enroll a student')).toBeTruthy();
    expect(screen.getByText('Hire a teacher')).toBeTruthy();
  });

  it('carries the selected domain to the steps page', () => {
    mockSearch = 'domain=Staff';
    setup(review());
    render(<CertificationReviewPage />);
    const hire = screen.getByText('Hire a teacher').closest('tr') as HTMLElement;
    fireEvent.click(within(hire).getByRole('button', { name: 'View steps' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/certification/runs/7/review/steps?scenarioId=2&domain=Staff',
    );
  });

  it('opens the steps page of a scenario from View steps', () => {
    setup(review());
    render(<CertificationReviewPage />);
    const enroll = screen.getByText('Enroll a student').closest('tr') as HTMLElement;
    fireEvent.click(within(enroll).getByRole('button', { name: 'View steps' }));
    expect(mockNavigate).toHaveBeenCalledWith('/certification/runs/7/review/steps?scenarioId=1');
  });

  it('shows the warning and hides the decisions when the run is no longer available', () => {
    setup(review(), { error: { statusCode: 404, message: 'Not Found' } });
    render(<CertificationReviewPage />);
    expect(screen.getByText('This run is no longer available for review.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByText('Enroll a student')).toBeTruthy();
  });

  it('offers a retry and keeps the decisions when a refetch fails for another reason', () => {
    setup(review(), { error: { statusCode: 500, message: 'Internal server error' } });
    render(<CertificationReviewPage />);
    expect(screen.queryByText('This run is no longer available for review.')).toBeNull();
    expect(
      screen.getByText("This run couldn't be refreshed. What you see may be out of date."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('shows Approve, Reject and Request changes when the run can be decided', () => {
    setup(review());
    render(<CertificationReviewPage />);

    for (const [name, decision] of [
      ['Approve', 'APPROVED'],
      ['Reject', 'REJECTED'],
      ['Request changes', 'CHANGES_REQUESTED'],
    ]) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByTestId('decision-modal').dataset).toMatchObject({ run: '7', decision });
    }
  });

  it.each(['APPROVED', 'REJECTED'] as const)('shows no decision buttons for %s', (status) => {
    setup(review({ status, canDecide: false }));
    render(<CertificationReviewPage />);

    for (const name of ['Approve', 'Reject', 'Request changes']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it.each(['APPROVED', 'REJECTED'] as const)('stays on the page after %s', (decision) => {
    setup(review());
    render(<CertificationReviewPage />);
    fireEvent.click(
      screen.getByRole('button', { name: decision === 'APPROVED' ? 'Approve' : 'Reject' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decision' }));

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockRemoveQueries).not.toHaveBeenCalled();
    expect(screen.queryByTestId('decision-modal')).toBeNull();
  });

  it('goes to the dashboard after Request changes and drops the review query only on unmount', () => {
    setup(review());
    const { unmount } = render(<CertificationReviewPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decision' }));

    expect(mockNavigate).toHaveBeenCalledWith('/certification/dashboard');
    // The query stops before the page leaves, and stays cached while the page is mounted.
    expect(mockReview).toHaveBeenLastCalledWith(7, false);
    expect(mockRemoveQueries).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Review certification run' })).toBeTruthy();

    unmount();
    expect(mockRemoveQueries).toHaveBeenCalledWith({
      queryKey: ['certification', 'review', 7],
    });
  });

  it('keeps the review query when the page unmounts without a change request', () => {
    setup(review());
    const { unmount } = render(<CertificationReviewPage />);
    unmount();
    expect(mockRemoveQueries).not.toHaveBeenCalled();
  });

  it('says the run was not found for an address without a valid run ID', () => {
    mockParams = { runId: 'abc' };
    setup(undefined);
    render(<CertificationReviewPage />);
    expect(screen.getByText("This certification run wasn't found.")).toBeTruthy();
  });
});
