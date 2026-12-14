import 'reflect-metadata';
import { ChakraProvider } from '@chakra-ui/react';
import {
  CERT_FORMER_USER_NAME,
  CERT_SYSTEM_ACTOR_NAME,
  CertificationRunEventDto,
} from '@edanalytics/models';
import { render, screen } from '@testing-library/react';
import { CertificationRunApprovedNotice } from './CertificationRunApprovedNotice';
import { useCertificationRunEvents } from './useCertificationRunEvents';

jest.mock('../../api', () => ({ methods: {} }));
jest.mock('./useCertificationRunEvents', () => ({ useCertificationRunEvents: jest.fn() }));

const LEAD =
  "Test validation is complete. The reviewer is finishing the final certification process, so steps can't be executed.";
const WITH_NAME = `${LEAD} Contact Ann Reviewer for more details.`;
const FALLBACK = `${LEAD} Contact your reviewer for more details.`;

const entry = (over: Partial<CertificationRunEventDto>): CertificationRunEventDto => ({
  eventId: 1,
  event: 'CREATED',
  fromStatus: null,
  toStatus: 'DRAFT',
  createdAt: '2026-11-20T15:30:00.000Z',
  actorName: 'Ann Vendor',
  comment: null,
  ...over,
});

const approval = entry({
  eventId: 9,
  event: 'APPROVED',
  fromStatus: 'IN_REVIEW',
  toStatus: 'APPROVED',
  actorName: 'Ann Reviewer',
});

const renderNotice = (state: Partial<ReturnType<typeof useCertificationRunEvents>> = {}) => {
  (useCertificationRunEvents as jest.Mock).mockReturnValue({
    events: [],
    hasMore: false,
    loadMore: jest.fn(),
    isLoadingMore: false,
    isLoading: false,
    isError: false,
    ...state,
  });
  return render(
    <ChakraProvider>
      <CertificationRunApprovedNotice teamId={2} runId={7} />
    </ChakraProvider>,
  );
};

describe('CertificationRunApprovedNotice', () => {
  beforeEach(() => jest.clearAllMocks());

  it('names the reviewer who approved the run', () => {
    renderNotice({
      events: [
        approval,
        entry({
          eventId: 8,
          event: 'PICKED_UP',
          fromStatus: 'READY_FOR_REVIEW',
          toStatus: 'IN_REVIEW',
          actorName: 'Bob Other',
        }),
      ],
    });
    expect(screen.getByRole('alert').textContent).toBe(WITH_NAME);
    expect(screen.getByText('Ann Reviewer').tagName).toBe('STRONG');
  });

  it('finds the approval even when it is not the first event', () => {
    renderNotice({ events: [entry({ eventId: 10, actorName: 'Bob Other' }), approval] });
    expect(screen.getByRole('alert').textContent).toBe(WITH_NAME);
  });

  it.each([
    ['loading', { isLoading: true, events: [] }],
    ['the history failed', { isError: true, events: [] }],
    ['no approval event', { events: [entry({})] }],
    ['the reviewer was deleted', { events: [{ ...approval, actorName: CERT_FORMER_USER_NAME }] }],
    ['the actor is the system', { events: [{ ...approval, actorName: CERT_SYSTEM_ACTOR_NAME }] }],
    ['the name is blank', { events: [{ ...approval, actorName: '  ' }] }],
  ])('falls back to "your reviewer" when %s', (_label, state) => {
    renderNotice(state);
    expect(screen.getByRole('alert').textContent).toBe(FALLBACK);
  });

  it("reads this run's history", () => {
    renderNotice();
    expect(useCertificationRunEvents).toHaveBeenCalledWith(2, 7);
  });
});
