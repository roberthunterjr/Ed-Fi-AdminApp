import 'reflect-metadata';
import { ChakraProvider } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CollapsibleSection } from './CollapsibleSection';

const renderSection = () =>
  render(
    <ChakraProvider>
      <CollapsibleSection title="Audit history" mt={6}>
        <p>Section body</p>
      </CollapsibleSection>
    </ChakraProvider>,
  );

describe('CollapsibleSection', () => {
  it('starts open, with a level-2 heading whose toggle is named by the title', () => {
    renderSection();

    expect(screen.getByRole('heading', { level: 2, name: 'Audit history' })).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Audit history' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Section body')).toBeTruthy();
  });

  it('collapses and expands its content', async () => {
    renderSection();
    const toggle = screen.getByRole('button', { name: 'Audit history' });

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(screen.queryByText('Section body')).toBeNull());

    fireEvent.click(toggle);
    await screen.findByText('Section body');
  });

  it('points the toggle at an element that stays when collapsed', async () => {
    renderSection();
    const toggle = screen.getByRole('button', { name: 'Audit history' });
    const controlledId = toggle.getAttribute('aria-controls') as string;

    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByText('Section body')).toBeNull());
    expect(document.getElementById(controlledId)).not.toBeNull();
  });

  it('keeps the gap under the heading inside the collapsing content', () => {
    renderSection();

    expect(
      getComputedStyle(screen.getByText('Section body').parentElement as HTMLElement).paddingTop,
    ).toBe('var(--chakra-space-3)');
  });

  it('passes box props through to the outer box', () => {
    renderSection();
    const box = screen.getByRole('heading', { name: 'Audit history' }).parentElement as HTMLElement;

    expect(getComputedStyle(box).marginTop).toBe('var(--chakra-space-6)');
  });
});
