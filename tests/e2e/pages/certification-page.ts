// SPDX-License-Identifier: Apache-2.0
// Licensed to the Ed-Fi Alliance under one or more agreements.
// The Ed-Fi Alliance licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { Locator, Page, expect } from '@playwright/test';
import type { OdsCredentials } from '../core/ods-credentials';
import {
  API_FETCH_TIMEOUT_MS,
  API_WRITE_TIMEOUT_MS,
  UI_RENDER_TIMEOUT_MS,
  clickNavLink,
} from './support';

/** Status labels of `STEP_STATUS_DISPLAY` (CertificationStatusIndicator) in the frontend. */
export const STEP_STATUS = {
  notExecuted: 'Not executed',
  running: 'Running',
  success: 'Successful',
  failed: 'Failed',
} as const;

/** What the run endpoint answers for an executed step (CertificationStepRunDto). */
export type StepRunResult = { status: string; scenarioStatus: string };

/** A validation parameter of a step: the label of its form field and the value to type. */
export type StepParameter = { label: RegExp; value: string };

/** The Certification Model option value these steps certify (CERT_MODEL.sis). */
const SIS_MODEL = 'SIS';

class CertificationPage {
  private readonly page: Page;
  private readonly myProductsLink: Locator;
  private readonly requestButton: Locator;
  private readonly modal: Locator;
  private readonly tableRows: Locator;

  constructor(page: Page) {
    this.page = page;
    this.myProductsLink = page.locator('a[title="My products"]');
    this.requestButton = page.getByRole('button', { name: 'Request New Certification' });
    this.modal = page.getByRole('dialog');
    // The steps page lists the steps in the first table; the scenarios page lists scenarios.
    this.tableRows = page.getByRole('table').first().locator('tbody tr');
  }

  async openMyProducts() {
    await clickNavLink(this.page, this.myProductsLink, /\/my-products\/?$/);
    await expect(this.page.getByRole('heading', { name: 'My products' })).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
  }

  /**
   * Requests a certification run for the data store whose credentials are `creds`. When the data
   * store already has an open run (only one is allowed per data store and model) the existing run
   * is opened instead, so a rerun on the same stack works.
   */
  async requestCertification(creds: OdsCredentials, environmentName: string): Promise<void> {
    await expect(this.requestButton).toBeVisible({ timeout: API_FETCH_TIMEOUT_MS });
    await this.requestButton.click();
    await expect(this.modal).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });

    await this.selectOption('Environment', (label) => label.startsWith(environmentName));
    await this.selectOption('Tenant');
    await this.selectOption('ODS');

    if ((await this.selectSisModel()) === 'chosen') {
      // Values go straight into the inputs; they are never logged or asserted on.
      await this.fillWithoutReporting(this.modal.getByLabel('Key', { exact: true }), creds.key);
      await this.fillWithoutReporting(
        this.modal.getByLabel('Secret', { exact: true }),
        creds.secret,
      );
      await this.modal.getByRole('button', { name: 'Validate credentials' }).click();
      await expect(this.modal.getByText(/Credentials validated/)).toBeVisible({
        timeout: API_WRITE_TIMEOUT_MS,
      });

      if ((await this.chooseSisModel()) === 'free') {
        await this.modal.getByRole('button', { name: 'Start Run' }).click();
        await expect(this.page).toHaveURL(/\/certification\/.*runs?\//, {
          timeout: API_WRITE_TIMEOUT_MS,
        });
        return;
      }
    }

    // Reuse the run that is already open, on the card of this environment.
    await this.modal.getByRole('button', { name: 'Cancel' }).click();
    await this.openRunLinks(environmentName).first().click();
    await expect(this.page).toHaveURL(/\/certification\/.*runs?\//, {
      timeout: UI_RENDER_TIMEOUT_MS,
    });
  }

  /**
   * The links into the open runs on the data store cards of `environmentName` (My products). A card
   * is the nearest ancestor of the environment's `<code>` label that holds run links.
   */
  private openRunLinks(environmentName: string): Locator {
    const literal = environmentName.includes("'") ? `"${environmentName}"` : `'${environmentName}'`;
    return this.page
      .locator(
        `xpath=//code[contains(normalize-space(), ${literal})]/ancestor::div[.//a[starts-with(@aria-label, 'Open ')]][1]`,
      )
      .getByRole('link', { name: /^Open .+ run on .+/ });
  }

  /**
   * The cells of a column of the first table, found by its header text, so that reordering the
   * columns does not make the test read the wrong one.
   */
  private async columnCells(header: string): Promise<Locator> {
    return this.tableRows.locator(`td:nth-child(${await this.columnPosition(header)})`);
  }

  /**
   * The 1-based position of the column whose header text is `header`. The page can still show the
   * previous page's table for a moment after a navigation, so wait until the header appears.
   */
  private async columnPosition(header: string): Promise<number> {
    const wanted = header.toLowerCase();
    let headers: string[] = [];
    const positionOf = async () => {
      headers = await this.page.getByRole('table').first().locator('thead th').allInnerTexts();
      // Chakra renders the headers uppercase (text-transform), and innerText returns them that way.
      return headers.map((text) => text.trim().toLowerCase()).indexOf(wanted);
    };
    try {
      await expect.poll(positionOf, { timeout: API_FETCH_TIMEOUT_MS }).toBeGreaterThanOrEqual(0);
    } catch {
      throw new Error(`No "${header}" column; the table has: ${headers.join(', ')}`);
    }
    return (await positionOf()) + 1;
  }

  async scenarioNames(): Promise<string[]> {
    await expect(this.page.getByRole('heading', { name: 'Scenarios' }).first()).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
    await expect(this.tableRows.first().getByRole('button', { name: 'Open Scenario' })).toBeVisible(
      {
        timeout: API_FETCH_TIMEOUT_MS,
      },
    );
    return (await this.columnCells('Scenario')).allInnerTexts();
  }

  async openScenario(name: string) {
    const row = this.tableRows.filter({
      has: this.page.getByRole('cell', { name, exact: true }),
    });
    const open = row.getByRole('button', { name: 'Open Scenario' });
    // Open Scenario is enabled once the credentials of the run are validated.
    await expect(open).toBeEnabled({ timeout: API_FETCH_TIMEOUT_MS });
    await open.click();
    await expect(this.page).toHaveURL(/scenarioId=/, { timeout: UI_RENDER_TIMEOUT_MS });
  }

  async stepNames(): Promise<string[]> {
    await expect(this.tableRows.first()).toBeVisible({ timeout: API_FETCH_TIMEOUT_MS });
    // The rows render as the steps arrive: the first row can be on screen alone for a moment, so
    // wait until two reads half a second apart agree.
    let previous: string[] = [];
    await expect
      .poll(
        async () => {
          const current = await (await this.columnCells('Step')).allInnerTexts();
          const stable = current.length > 0 && current.join('|') === previous.join('|');
          previous = current;
          return stable;
        },
        { timeout: API_FETCH_TIMEOUT_MS, intervals: [500] },
      )
      .toBe(true);
    return previous;
  }

  /**
   * Opens the step, fills the validation parameters it asks for and executes it, waiting until it
   * leaves the running state. `parameters` maps a field label (matched against the form labels of
   * the step) to the value to type; a field with no match stays empty and keeps Execute disabled.
   */
  async executeStep(index: number, parameters: StepParameter[] = []): Promise<StepRunResult> {
    const row = this.tableRows.nth(index);
    await row.getByRole('button', { name: 'Open' }).click();
    const execute = this.page.getByRole('button', { name: 'Execute step' });
    await expect(execute).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    // The parameter form sits next to the Execute button; the credential form is the only other
    // one with inputs on the page (Key, Secret).
    const form = this.page.locator('form');
    for (const labelText of await form.locator('label').allInnerTexts()) {
      const parameter = parameters.find(({ label }) => label.test(labelText));
      if (parameter) await form.getByLabel(labelText, { exact: true }).fill(parameter.value);
    }
    await expect(
      execute,
      `Execute step stayed disabled for step ${index + 1}; its parameters: ${(await form.locator('label').allInnerTexts()).join(', ')}`,
    ).toBeEnabled({ timeout: UI_RENDER_TIMEOUT_MS });
    // Wait for the run request itself: on a run that was executed before, the row already shows a
    // result, so "no Running and no Not executed" is true before the click has any effect.
    const executed = this.page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/certification\/runs\/\d+\/steps?\//.test(response.url()),
      { timeout: API_WRITE_TIMEOUT_MS },
    );
    await execute.click();
    const response = await executed;
    expect(response.ok(), `Execute step ${index + 1} answered ${response.status()}`).toBe(true);
    const result = (await response.json()) as StepRunResult;
    await expect(row.getByText(STEP_STATUS.running)).toHaveCount(0, {
      timeout: API_WRITE_TIMEOUT_MS,
    });
    await expect(row.getByText(STEP_STATUS.notExecuted)).toHaveCount(0, {
      timeout: API_WRITE_TIMEOUT_MS,
    });
    return result;
  }

  /** Goes from the steps page back to the Scenarios page of the run. */
  async backToScenarios() {
    await this.page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(this.page.getByRole('heading', { name: 'Scenarios' }).first()).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
  }

  /** The run ID of the page's address, set once a run is opened. */
  runIdFromUrl(): number {
    const match = this.page.url().match(/\/certification\/runs\/(\d+)/);
    if (!match) throw new Error(`Not on a certification run page: ${this.page.url()}`);
    return Number(match[1]);
  }

  /**
   * Sends the run to review from the Scenarios page: the Send to Review button enables once
   * every scenario of the run succeeded, and the confirmation's Send posts the transition.
   */
  async sendRunToReview() {
    const send = this.page.getByRole('button', { name: 'Send to Review' });
    await expect(send).toBeEnabled({ timeout: API_FETCH_TIMEOUT_MS });
    await send.click();
    await expect(this.modal).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    await this.modal.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(this.page.getByText('Run sent to review')).toBeVisible({
      timeout: API_WRITE_TIMEOUT_MS,
    });
  }

  async withdrawRun(reason: string) {
    await this.page.getByRole('button', { name: 'Withdraw', exact: true }).click();
    await expect(this.modal).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    await this.modal.getByLabel('Reason').fill(reason);
    await this.modal.getByRole('button', { name: 'Withdraw', exact: true }).click();
    await expect(this.page.getByText('Run withdrawn')).toBeVisible({
      timeout: API_WRITE_TIMEOUT_MS,
    });
  }

  /**
   * Asserts the run's workflow status badge (CERT_RUN_STATUS_LABELS) in the Scenarios page's review
   * bar. Audit history rows are status badges too, so the search stays inside the bar.
   */
  async expectRunStatus(label: string) {
    const badge = this.page
      .getByTestId('certification-run-review-bar')
      .locator('.chakra-badge', { hasText: new RegExp(`^${label}$`) });
    await expect(badge).toBeVisible({ timeout: API_FETCH_TIMEOUT_MS });
  }

  /**
   * Asserts the run is locked. Matches both lock messages case-insensitively: the review bar's
   * "Steps can't be executed…" notes and the approved notice "The reviewer is completing the
   * final certification process, so steps can't be executed."
   */
  async expectStepsLocked() {
    await expect(this.page.getByText(/steps can't be executed/i)).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
  }

  /** Asserts the run is editable again: no locked note, and Send to Review is offered. */
  async expectStepsExecutable() {
    await expect(this.page.getByRole('button', { name: 'Send to Review' })).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
    await expect(this.page.getByText(/steps can't be executed/i)).toHaveCount(0);
  }

  /** The status label of a scenario on the Scenarios page ("Successful" once all its steps pass). */
  async scenarioStatus(name: string): Promise<string> {
    const row = this.tableRows.filter({
      has: this.page.getByRole('cell', { name, exact: true }),
    });
    const status = row.locator(`td:nth-child(${await this.columnPosition('Status')})`);
    return (await status.innerText()).trim();
  }

  async stepStatus(index: number): Promise<string> {
    const text = await (await this.columnCells('Status')).nth(index).innerText();
    return text.trim();
  }

  /**
   * Types a value into a React input without `locator.fill(value)`: the reporters (Allure, trace)
   * print the value in the step title `Fill "<value>"`, which would put the ODS secret in the report.
   */
  private async fillWithoutReporting(input: Locator, value: string) {
    await input.evaluate((element, text) => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setValue?.call(element, text);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }

  /** Selects an option of a native select in the modal; by default the first real option. */
  private async selectOption(
    label: string,
    pickLabel: (optionLabel: string) => boolean = () => true,
  ) {
    const select = this.modal.getByLabel(label, { exact: true });
    await expect(select).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    // A list with a single option is chosen by the app and disabled; wait for it to settle.
    await expect
      .poll(async () => (await select.locator('option').allInnerTexts()).length, {
        timeout: API_FETCH_TIMEOUT_MS,
      })
      .toBeGreaterThan(1);
    if (await select.isDisabled()) return;
    const labels = await select.locator('option').allInnerTexts();
    const wanted = labels.find((text, index) => index > 0 && pickLabel(text));
    if (wanted === undefined) throw new Error(`No option for "${label}" matched`);
    await select.selectOption({ label: wanted });
  }

  /**
   * Chooses SIS so the modal asks for its credentials: 'chosen' once the Key field shows, 'open'
   * when SIS already has an open run on the data store.
   */
  private async selectSisModel(): Promise<'open' | 'chosen'> {
    const model = this.modal.getByLabel('Certification Model', { exact: true });
    await expect(model).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    const sis = model.locator(`option[value="${SIS_MODEL}"]`);
    const key = this.modal.getByLabel('Key', { exact: true });
    let settled: 'open' | 'chosen' | undefined;
    const state = async () => {
      if ((await sis.innerText()).includes('already open')) return (settled = 'open');
      if ((await model.inputValue()) !== SIS_MODEL && (await sis.isEnabled())) {
        await model.selectOption(SIS_MODEL);
      }
      settled = (await key.isVisible()) ? 'chosen' : undefined;
      return settled;
    };
    await expect.poll(state, { timeout: API_FETCH_TIMEOUT_MS }).toBeDefined();
    return settled as 'open' | 'chosen';
  }

  /**
   * Chooses SIS as the Certification Model and waits for the data store's open runs to load: 'open'
   * when SIS already has an open run, 'free' when SIS is selected and Start Run is enabled. Start Run
   * stays disabled while the lookup is pending. SIS must still be the value when Start Run enables:
   * if the lookup finds SIS open after it was chosen, the app falls back to the only other model.
   */
  private async chooseSisModel(): Promise<'open' | 'free'> {
    const model = this.modal.getByLabel('Certification Model', { exact: true });
    await expect(model).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    const sis = model.locator(`option[value="${SIS_MODEL}"]`);
    const start = this.modal.getByRole('button', { name: 'Start Run' });
    let settled: 'open' | 'free' | undefined;
    const state = async () => {
      if ((await sis.innerText()).includes('already open')) return (settled = 'open');
      if ((await model.inputValue()) !== SIS_MODEL && (await sis.isEnabled())) {
        await model.selectOption(SIS_MODEL);
      }
      const free = (await model.inputValue()) === SIS_MODEL && (await start.isEnabled());
      settled = free ? 'free' : undefined;
      return settled;
    };
    await expect.poll(state, { timeout: API_FETCH_TIMEOUT_MS }).toBeDefined();
    return settled as 'open' | 'free';
  }
}

export default CertificationPage;
