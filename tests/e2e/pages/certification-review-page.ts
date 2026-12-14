// SPDX-License-Identifier: Apache-2.0
// Licensed to the Ed-Fi Alliance under one or more agreements.
// The Ed-Fi Alliance licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { Page, expect } from '@playwright/test';
import { API_FETCH_TIMEOUT_MS, API_WRITE_TIMEOUT_MS, UI_RENDER_TIMEOUT_MS } from './support';

export type ReviewDecision = 'Approve' | 'Reject' | 'Request changes';

/** The toast each saved decision shows (CertificationReviewDecisionModal). */
const DECISION_TOAST: Record<ReviewDecision, string> = {
  Approve: 'Run approved',
  Reject: 'Run rejected',
  'Request changes': 'Changes requested',
};

/** The global reviewer's side: the Certification Dashboard and the review page of one run. */
class CertificationReviewPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async openDashboard() {
    await this.page.goto('/adminapp/certification/dashboard');
    await expect(this.page.getByRole('heading', { name: 'Certification dashboard' })).toBeVisible({
      timeout: API_FETCH_TIMEOUT_MS,
    });
  }

  /**
   * Picks up the first run of the "Waiting for review" queue and lands on its review page. The
   * URL assertion pins it to `runId`: the suite keeps a single run in the queue, so a different
   * run here means leaked state from another test.
   */
  async pickUpRun(runId: number) {
    const pickUp = this.page.getByRole('button', { name: 'Pick up' }).first();
    await expect(pickUp).toBeVisible({ timeout: API_FETCH_TIMEOUT_MS });
    await pickUp.click();
    await expect(this.page).toHaveURL(new RegExp(`/certification/runs/${runId}/review$`), {
      timeout: API_WRITE_TIMEOUT_MS,
    });
  }

  /**
   * Decides the run that is In review. The decision button and the modal's confirm button share
   * their name, so each is looked up in its own container. Request changes requires a comment
   * and navigates back to the dashboard; Approve and Reject stay on the review page.
   */
  async decide(decision: ReviewDecision, comment?: string) {
    const decisionButtons = this.page.getByRole('group', { name: 'Decision' });
    const open = decisionButtons.getByRole('button', { name: decision, exact: true });
    await expect(open).toBeVisible({ timeout: API_FETCH_TIMEOUT_MS });
    await open.click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: UI_RENDER_TIMEOUT_MS });
    if (comment !== undefined) await dialog.locator('textarea').fill(comment);
    await dialog.getByRole('button', { name: decision, exact: true }).click();
    await expect(this.page.getByText(DECISION_TOAST[decision]).first()).toBeVisible({
      timeout: API_WRITE_TIMEOUT_MS,
    });
  }
}

export default CertificationReviewPage;
