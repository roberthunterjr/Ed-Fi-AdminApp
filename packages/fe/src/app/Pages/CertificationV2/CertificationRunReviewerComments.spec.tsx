import 'reflect-metadata';
import { ChakraProvider } from '@chakra-ui/react';
import {
  CERT_REVIEW_DECISION,
  CertificationRunCommentDto,
  CertReviewDecision,
} from '@edanalytics/models';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CertificationRunReviewerComments } from './CertificationRunReviewerComments';
import { useCertificationRunComments } from './useCertificationRunComments';

jest.mock('../../api', () => ({ methods: {} }));
jest.mock('./useCertificationRunComments', () => ({ useCertificationRunComments: jest.fn() }));

const CREATED_AT = '2026-11-20T15:30:00.000Z';
const DATE = new Date(CREATED_AT).toLocaleString(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const comment = (
  commentId: number,
  decision: CertReviewDecision,
  reviewerName: string,
  text: string,
): CertificationRunCommentDto => ({
  commentId,
  createdAt: CREATED_AT,
  reviewerName,
  decision,
  text,
});

// jsdom's computed style ignores specificity, so Chakra's `* { border-width: 0 }` reset can win.
const declaredCss = (element: HTMLElement) => {
  const classes = Array.from(element.classList).map((name) => `.${name} `);
  return Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from((sheet as CSSStyleSheet).cssRules))
    .map((rule) => rule.cssText)
    .filter((text) => classes.some((prefix) => text.startsWith(prefix)))
    .join('\n');
};

const renderCard = (comments: CertificationRunCommentDto[]) => {
  (useCertificationRunComments as jest.Mock).mockReturnValue({ comments });
  return render(
    <ChakraProvider>
      <CertificationRunReviewerComments teamId={2} runId={7} />
    </ChakraProvider>,
  );
};

describe('CertificationRunReviewerComments', () => {
  beforeAll(() => {
    jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => jest.clearAllMocks());

  it('renders nothing when the run has no comments', () => {
    renderCard([]);

    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows a "Reviewer comments" heading that names the list', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);

    expect(screen.getByRole('heading', { level: 2, name: 'Reviewer comments' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Reviewer comments' })).toBeTruthy();
  });

  it('writes each decision as a sentence with the reviewer, the date and the comment', () => {
    renderCard([
      comment(3, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good'),
      comment(2, CERT_REVIEW_DECISION.REJECTED, 'Bob Reviewer', 'Not compliant'),
      comment(1, CERT_REVIEW_DECISION.CHANGES_REQUESTED, 'Cy Reviewer', 'Please fix step 2'),
    ]);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain(
      `Ann Reviewer approved this run on ${DATE} with the following comments:`,
    );
    expect(items[1].textContent).toContain(
      `Bob Reviewer rejected this run on ${DATE} for the following reason:`,
    );
    expect(items[2].textContent).toContain(
      `Cy Reviewer requested changes to this run on ${DATE} with the following comments:`,
    );
    for (const text of ['Looks good', 'Not compliant', 'Please fix step 2']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it('starts each sentence with the reviewer, with no decision badge', () => {
    renderCard([
      comment(3, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good'),
      comment(2, CERT_REVIEW_DECISION.REJECTED, 'Bob Reviewer', 'Not compliant'),
      comment(1, CERT_REVIEW_DECISION.CHANGES_REQUESTED, 'Cy Reviewer', 'Please fix step 2'),
    ]);

    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent?.startsWith('Ann Reviewer')).toBe(true);
    expect(items[1].textContent?.startsWith('Bob Reviewer')).toBe(true);
    expect(items[2].textContent?.startsWith('Cy Reviewer')).toBe(true);
  });

  it('marks the date up as a machine-readable time', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.REJECTED, 'Bob Reviewer', 'Not compliant')]);

    expect(screen.getByText(DATE).getAttribute('datetime')).toBe(CREATED_AT);
  });

  it('keeps the API order across review rounds', () => {
    renderCard([
      comment(2, CERT_REVIEW_DECISION.REJECTED, 'Bob Reviewer', 'Second round'),
      comment(1, CERT_REVIEW_DECISION.CHANGES_REQUESTED, 'Ann Reviewer', 'First round'),
    ]);

    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('Second round');
    expect(items[1].textContent).toContain('First round');
  });

  it('falls back to a generic sentence for a decision it does not know', () => {
    renderCard([
      comment(1, 'ESCALATED' as CertReviewDecision, 'Dee Reviewer', 'Sent to the board'),
    ]);

    expect(screen.getByRole('listitem').textContent).toContain(
      `Dee Reviewer reviewed this run on ${DATE} with the following comments:`,
    );
    expect(screen.getByText('Sent to the board')).toBeTruthy();
  });

  it('leaves space below the card, like the review bar above it', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);

    const card = screen.getByRole('heading', { name: 'Reviewer comments' }).parentElement;
    expect(card?.contains(screen.getByRole('list'))).toBe(true);
    expect(getComputedStyle(card as HTMLElement).marginBottom).toBe('var(--chakra-space-4)');
  });

  it('keeps line breaks in a comment', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.REJECTED, 'Bob', 'Line one\nLine two')]);

    expect(getComputedStyle(screen.getByText(/Line one/)).whiteSpace).toBe('pre-wrap');
  });

  it('starts open, with a toggle named "Reviewer comments"', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);

    const toggle = screen.getByRole('button', { name: 'Reviewer comments' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('list')).toBeTruthy();
  });

  it('collapses and expands the comments', async () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);
    const toggle = screen.getByRole('button', { name: 'Reviewer comments' });

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(screen.queryByRole('list')).toBeNull());

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await screen.findByRole('list', { name: 'Reviewer comments' });
  });

  it('points the toggle at an element that stays when collapsed', async () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);
    const toggle = screen.getByRole('button', { name: 'Reviewer comments' });
    const controlledId = toggle.getAttribute('aria-controls') as string;
    expect(document.getElementById(controlledId)).not.toBeNull();

    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByRole('list')).toBeNull());
    expect(document.getElementById(controlledId)).not.toBeNull();
  });

  it('sets the box apart with a bordered gray.50 tint', () => {
    renderCard([comment(1, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good')]);

    const card = screen.getByRole('heading', { name: 'Reviewer comments' })
      .parentElement as HTMLElement;
    expect(getComputedStyle(card).background).toBe('var(--chakra-colors-gray-50)');
    expect(declaredCss(card)).toContain('border-width: 1px;');
    expect(declaredCss(card)).toContain('border-color: var(--chakra-colors-gray-200);');
  });

  it('colours each comment by its decision', () => {
    renderCard([
      comment(4, CERT_REVIEW_DECISION.APPROVED, 'Ann Reviewer', 'Looks good'),
      comment(3, CERT_REVIEW_DECISION.REJECTED, 'Bob Reviewer', 'Not compliant'),
      comment(2, CERT_REVIEW_DECISION.CHANGES_REQUESTED, 'Cy Reviewer', 'Please fix step 2'),
      comment(1, 'ESCALATED' as CertReviewDecision, 'Dee Reviewer', 'Sent to the board'),
    ]);

    const expectedColours = [
      'var(--chakra-colors-green-500)',
      'var(--chakra-colors-red-500)',
      'var(--chakra-colors-orange-500)',
      'var(--chakra-colors-gray-400)',
    ];
    screen.getAllByRole('listitem').forEach((item, index) => {
      expect(getComputedStyle(item).borderInlineStartColor).toBe(expectedColours[index]);
    });
  });
});
