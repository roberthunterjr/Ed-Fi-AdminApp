import 'reflect-metadata';
import { render, screen } from '@testing-library/react';
import { CertificationStepName } from './CertificationStepName';

describe('CertificationStepName', () => {
  it('shows the name without its tokens, with PATH and Optional badges', () => {
    const { container } = render(
      <CertificationStepName
        name="13 - [PATH 1] [optional] 1st Intervention staffs is valid"
        isOptional
        pathChoice={1}
        showOptionalBadge
      />,
    );

    expect(screen.getByText('PATH 1')).toBeTruthy();
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(container.textContent).toBe('13 - 1st Intervention staffs is validPATH 1Optional');
  });

  it('shows a plain name with no badges', () => {
    const { container } = render(
      <CertificationStepName
        name="01 - 1st Student is valid"
        isOptional={false}
        pathChoice={null}
        showOptionalBadge={false}
      />,
    );

    expect(container.textContent).toBe('01 - 1st Student is valid');
  });

  it('leaves out the Optional badge when told to, still without the token', () => {
    const { container } = render(
      <CertificationStepName
        name="05 - [optional] Delete the event"
        isOptional
        pathChoice={null}
        showOptionalBadge={false}
      />,
    );

    expect(container.textContent).toBe('05 - Delete the event');
  });
});
