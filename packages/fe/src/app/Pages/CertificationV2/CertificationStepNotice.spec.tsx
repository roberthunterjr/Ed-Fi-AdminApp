import 'reflect-metadata';
import { ChakraProvider } from '@chakra-ui/react';
import {
  CERT_RUN_CATALOG_OUTDATED,
  CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT,
} from '@edanalytics/models';
import { render, screen } from '@testing-library/react';
import {
  canRunStepIn,
  CertificationStepNotice,
  stepNoticeStateOf,
} from './CertificationStepNotice';

const runnable = {
  runModel: 'MTSS' as const,
  isModelRunnable: true,
  isCatalogOutdated: false,
  takenPathChoice: undefined,
  missingNeeds: [],
  hasParameters: false,
};
const missing = [{ scenarioName: 'Publish', anyOfPathChoices: [] }];

describe('stepNoticeStateOf', () => {
  it('puts a model that cannot run first', () => {
    expect(
      stepNoticeStateOf({
        ...runnable,
        isModelRunnable: false,
        isCatalogOutdated: true,
        takenPathChoice: 1,
      }).kind,
    ).toBe('modelNotRunnable');
  });

  it('puts an outdated catalog before a taken path', () => {
    expect(
      stepNoticeStateOf({ ...runnable, isCatalogOutdated: true, takenPathChoice: 1 }).kind,
    ).toBe('catalogOutdated');
  });

  it('puts a taken path before missing needs', () => {
    expect(stepNoticeStateOf({ ...runnable, takenPathChoice: 2, missingNeeds: missing })).toEqual({
      kind: 'pathTaken',
      takenPathChoice: 2,
    });
  });

  it('blocks on missing needs', () => {
    expect(stepNoticeStateOf({ ...runnable, missingNeeds: missing })).toEqual({
      kind: 'blocked',
      missingNeeds: missing,
    });
  });

  it('asks for parameters, or says the step is ready', () => {
    expect(stepNoticeStateOf({ ...runnable, hasParameters: true }).kind).toBe('needsParameters');
    expect(stepNoticeStateOf(runnable).kind).toBe('ready');
  });
});

describe('canRunStepIn', () => {
  it('lets only a step that needs parameters or is ready run', () => {
    expect(canRunStepIn({ kind: 'needsParameters' })).toBe(true);
    expect(canRunStepIn({ kind: 'ready' })).toBe(true);
    expect(canRunStepIn({ kind: 'pathTaken', takenPathChoice: 1 })).toBe(false);
    expect(canRunStepIn({ kind: 'blocked', missingNeeds: missing })).toBe(false);
    expect(canRunStepIn({ kind: 'catalogOutdated' })).toBe(false);
  });
});

describe('CertificationStepNotice', () => {
  const renderOutdated = (canWithdraw: boolean) =>
    render(
      <ChakraProvider>
        <CertificationStepNotice state={{ kind: 'catalogOutdated' }} canWithdraw={canWithdraw} />
      </ChakraProvider>,
    );

  it('tells the user to withdraw an outdated run when they can', () => {
    renderOutdated(true);
    expect(screen.getByRole('alert').textContent).toBe(
      `${CERT_RUN_CATALOG_OUTDATED} ${CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT}`,
    );
  });

  it('only says the steps cannot run when the user cannot withdraw the run', () => {
    renderOutdated(false);
    expect(screen.getByRole('alert').textContent).toBe(CERT_RUN_CATALOG_OUTDATED);
  });
});
