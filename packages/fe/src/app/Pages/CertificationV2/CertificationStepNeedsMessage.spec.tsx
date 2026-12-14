import 'reflect-metadata';
import { render, screen } from '@testing-library/react';
import { CertificationStepNeedsMessage } from './CertificationStepNeedsMessage';

const PUBLISH = {
  scenarioName: 'Publish and Maintain Intervention Definitions',
  anyOfPathChoices: [],
};
const STAFF = {
  scenarioName: 'Associate Staff with Intervention Delivery',
  anyOfPathChoices: [1, 2],
};

describe('CertificationStepNeedsMessage', () => {
  it('names one scenario in a sentence', () => {
    const { container } = render(<CertificationStepNeedsMessage missing={[PUBLISH]} />);

    expect(container.textContent).toBe(
      "Run 'Publish and Maintain Intervention Definitions' first.",
    );
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('lists several scenarios, naming the path choices that would do', () => {
    render(<CertificationStepNeedsMessage missing={[PUBLISH, STAFF]} />);

    expect(screen.getByText('Run these scenarios first:')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Publish and Maintain Intervention Definitions',
      'Associate Staff with Intervention Delivery (PATH 1 or PATH 2)',
    ]);
  });
});
