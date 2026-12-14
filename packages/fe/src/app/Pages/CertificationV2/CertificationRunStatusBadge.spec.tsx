import 'reflect-metadata';
import { ChakraProvider } from '@chakra-ui/react';
import { CERT_RUN_STATUS_LABELS, CertRunStatus } from '@edanalytics/models';
import { render, screen } from '@testing-library/react';
import { CertificationRunStatusBadge } from './CertificationRunStatusBadge';
import { CERT_RUN_STATUS_COLOR } from './certificationRunStatus';

const renderBadge = (status: CertRunStatus, truncate?: boolean) =>
  render(
    <ChakraProvider>
      <CertificationRunStatusBadge status={status} truncate={truncate} />
    </ChakraProvider>,
  );

describe('CertificationRunStatusBadge', () => {
  it.each(Object.keys(CERT_RUN_STATUS_COLOR) as CertRunStatus[])(
    'shows %s with its label and colour',
    (status) => {
      renderBadge(status);
      const badge = screen.getByText(CERT_RUN_STATUS_LABELS[status]);
      expect(badge.classList.contains('chakra-badge')).toBe(true);
      expect(getComputedStyle(badge).getPropertyValue('--badge-bg')).toContain(
        `--chakra-colors-${CERT_RUN_STATUS_COLOR[status]}-100`,
      );
    },
  );

  it('falls back to the raw status on gray for an unknown status', () => {
    renderBadge('ESCALATED' as CertRunStatus);
    const badge = screen.getByText('ESCALATED');
    expect(badge.classList.contains('chakra-badge')).toBe(true);
    expect(getComputedStyle(badge).getPropertyValue('--badge-bg')).toContain(
      '--chakra-colors-gray-100',
    );
  });

  it('uses the Scenarios-page size', () => {
    renderBadge('DRAFT');
    const style = getComputedStyle(screen.getByText('Draft'));
    expect(style.fontSize).toBe('var(--chakra-fontSizes-sm)');
    expect(style.paddingInlineStart).toBe('var(--chakra-space-2)');
  });

  it('stays whole and untitled by default', () => {
    renderBadge('READY_FOR_REVIEW_WITH_CHANGES');
    const badge = screen.getByText('Ready for review with new changes');
    expect(badge.getAttribute('title')).toBeNull();
    expect(getComputedStyle(badge).textOverflow).not.toBe('ellipsis');
  });

  it('when truncated, ends in an ellipsis and keeps the full label in its title', () => {
    renderBadge('READY_FOR_REVIEW_WITH_CHANGES', true);
    const badge = screen.getByText('Ready for review with new changes');
    expect(badge.getAttribute('title')).toBe('Ready for review with new changes');
    const style = getComputedStyle(badge);
    expect(style.textOverflow).toBe('ellipsis');
    expect(style.overflow).toBe('hidden');
    expect(style.minWidth).toBe('0px');
  });
});
