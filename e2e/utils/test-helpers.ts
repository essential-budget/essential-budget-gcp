/**
 * E2E Test Helpers
 *
 * Common utilities to avoid race conditions in Playwright tests.
 * All helpers use deterministic waits (network responses, element states)
 * rather than arbitrary timeouts.
 */

import { expect, Locator, Page } from '@playwright/test';

/**
 * Open the receipt scan file chooser, viewport-agnostically.
 *
 * The scan menu renders per platform (ScanReceiptMenu): desktop gets a
 * dialog with a click-to-browse drop zone (`scan-upload-dropzone`), phones
 * get an IonActionSheet drawer whose "Upload File or PDF" entry opens the
 * picker directly. This clicks the scan control, then whichever affordance
 * the viewport rendered, and resolves with the FileChooser ready for
 * `setFiles(...)`.
 */
export async function openScanFileChooser(
  page: Page,
): Promise<import('@playwright/test').FileChooser> {
  await page.locator('[data-testid="scan-fab"]:visible').click();
  const dropzone = page.locator('[data-testid="scan-upload-dropzone"]:visible');
  const drawerEntry = page
    .getByRole('button', { name: 'Upload File or PDF' })
    .first();
  await expect(dropzone.or(drawerEntry).first()).toBeVisible({
    timeout: 10000,
  });
  const fileChooserPromise = page.waitForEvent('filechooser');
  if (await dropzone.isVisible()) {
    await dropzone.click();
  } else {
    await drawerEntry.click();
  }
  return fileChooserPromise;
}

/**
 * Wait for the app to be fully loaded and ready for interaction.
 * This is critical for mobile-safari which has slower IndexedDB initialization.
 *
 * The app goes through these states:
 * 1. Empty root div (waiting for React to render)
 * 2. Theme initialization (returns null, may show browser loading)
 * 3. IonApp renders with router
 *
 * This function waits for the IonApp to be visible, indicating React has
 * fully hydrated and the app is ready.
 *//**
 * Step one period back in a report or planner, viewport-agnostically.
 *
 * DateRangeNavigator renders the prev/next arrows inline on a wide window and
 * moves them inside the "Change time period" popover on a compact one, so a
 * direct click on "Previous Period" finds nothing on any phone project. This
 * opens the popover when that is where the arrow lives, clicks it, and closes
 * the popover again so it does not sit over the content (or a screenshot).
 *
 * Returns false when there is no period navigation to use (some charts have
 * none, and it is disabled at the history limit), so callers can guard on the
 * result instead of a try/catch.
 */
export async function goToPreviousPeriod(page: Page): Promise<boolean> {
  const previousArrow = () =>
    page
      .getByRole('button', { name: /Previous Period/i })
      .filter({ visible: true })
      .first();

  let openedPopover = false;
  if ((await previousArrow().count()) === 0) {
    const periodButton = page
      .getByRole('button', { name: 'Change time period' })
      .filter({ visible: true })
      .first();
    if ((await periodButton.count()) === 0) return false;
    await periodButton.click();
    await expect(previousArrow()).toBeVisible({ timeout: 5000 });
    openedPopover = true;
  }

  const closePopover = async () => {
    if (!openedPopover) return;
    await page.keyboard.press('Escape');
    // The popover unmounts its content, taking the arrow with it.
    await expect(previousArrow()).toHaveCount(0, { timeout: 5000 });
  };

  if (!(await previousArrow().isEnabled())) {
    await closePopover();
    return false;
  }
  await previousArrow().click();
  await closePopover();
  return true;
}

export async function waitForAppReady(
  page: Page,
  timeout = 30000,
): Promise<void> {
  // Wait for Ionic app shell to be visible (React has rendered)
  await expect(page.locator('ion-app')).toBeVisible({ timeout });

  // Brief stabilization for Ionic's initialization to complete
  await page.waitForTimeout(500);
}

/**
 * Park the pointer on empty space and drop focus before the end-of-test
 * screenshot. Playwright leaves the cursor wherever the last action landed, so
 * a list row (or any `button` item) can render with a stray hover/active band
 * in the auto-captured screenshot. Call at the end of a test whose final shot
 * should look idle.
 */
export async function parkCursor(page: Page): Promise<void> {
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    // Closing a modal restores focus to its trigger; for an ion-item row that
    // focus lives on a shadow-DOM <button>, which blurring activeElement does
    // not reach. Clear it directly so the row has no lingering focus highlight.
    document.querySelectorAll('ion-item').forEach((el) => {
      (el as HTMLElement).blur();
      el.shadowRoot?.querySelector('button')?.blur();
    });
  });
}

/**
 * Click a Save button after waiting for it to be enabled.
 * Prevents flaky tests when form validation is async.
 *
 * Ionic's ion-button has a shadow DOM that can cause click issues.
 * This helper tries multiple click methods for cross-browser compatibility.
 *
 * On mobile-safari, the modal content (including the Save button) may not be
 * immediately attached to the DOM even after the modal is visible. We first
 * wait for the button to exist, then wait for it to be enabled.
 */
export async function clickSaveButton(
  modal: Locator,
  timeout = 5000,
): Promise<void> {
  // StandardModalLayout renders Save via EBToolbar as a native <button>
  // with aria-label/title "Save" (the old ion-button[title="Save"] is gone)
  const saveButton = modal.getByRole('button', { name: 'Save', exact: true });

  // First wait for button to exist in DOM (mobile-safari renders modal content slower)
  await expect(saveButton).toBeAttached({ timeout });

  // Then wait for it to be enabled (form validation may be async)
  await expect(saveButton).toBeEnabled({ timeout });

  // Brief stabilization - Ionic modals need time after form changes
  await modal.page().waitForTimeout(300);

  // Try a normal click first (actionability checks ensure the events
  // actually reach the button - force:true can silently hit an overlay).
  // Fall back to a JS-level click, which bypasses event interception
  // entirely (Firefox has issues with Ionic toolbars).
  try {
    await saveButton.click({ timeout: 2000 });
  } catch {
    // The click may have fired and closed the modal before Playwright
    // finished its post-click bookkeeping. Only retry while the Save button
    // is still around; a vanished button means the save already happened.
    if (await saveButton.isVisible().catch(() => false)) {
      await saveButton.evaluate((el: HTMLElement) => el.click());
    }
  }
}

/**
 * Click an AG Grid row after waiting for animation to complete.
 * AG Grid uses ag-opacity-zero class during row transitions.
 * Includes stabilization wait for reliable selection.
 */
export async function clickGridRow(
  row: Locator,
  timeout = 5000,
): Promise<void> {
  // Wait for animation to complete (row exits ag-opacity-zero state)
  await expect(row).not.toHaveClass(/ag-opacity-zero/, { timeout });
  await row.scrollIntoViewIfNeeded();

  // Brief stabilization wait before clicking (AG Grid needs this for reliable selection)
  await row.page().waitForTimeout(100);

  // Click on the second gridcell (first data cell after icon column)
  // IMPORTANT: Don't click on the first cell (icon/drag handle) because AG Grid
  // intercepts events on registered drag handles, preventing onRowClicked from firing.
  // This caused flaky tests where rows appeared visually selected but the React state
  // wasn't updated because the callback never fired.
  const cells = row.locator('.ag-cell');
  const cellCount = await cells.count();

  if (cellCount > 1) {
    // Click the second cell (first data cell, after icon column)
    await cells.nth(1).click();
  } else if (cellCount === 1) {
    // Fallback: only one cell available
    await cells.first().click();
  } else {
    // Last resort: click the row itself
    await row.click();
  }

  // Brief wait for AG Grid to process the selection
  await row.page().waitForTimeout(100);
}

/**
 * Perform a delete action and wait for the DELETE API call to complete.
 * Use this before checking if an element is gone from the UI.
 */
export async function performDeleteAndWait(
  page: Page,
  clickAction: () => Promise<void>,
  timeout = 10000,
): Promise<void> {
  const deletePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/') &&
      response.request().method() === 'DELETE',
    { timeout },
  );
  await clickAction();
  await deletePromise;
}

/**
 * Perform a delete action and wait for the DELETE call to complete.
 * After the DELETE succeeds, the caller should use Playwright's expect().not.toBeVisible()
 * with a sufficient timeout to wait for the UI to update.
 *
 * @param page - Playwright page
 * @param clickAction - Function that triggers the delete (e.g., clicking confirm button)
 * @param _entityType - Entity being deleted (for documentation, not used)
 */
export async function performDeleteAndWaitForRefetch(
  page: Page,
  clickAction: () => Promise<void>,
  _entityType: 'budget' | 'account' | 'categor' | 'flow' | 'histor',
  timeout = 10000,
): Promise<void> {
  // Set up listener BEFORE clicking to ensure we catch the response
  const deletePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/') &&
      response.request().method() === 'DELETE' &&
      response.status() >= 200 &&
      response.status() < 300,
    { timeout },
  );

  await clickAction();

  // Wait for DELETE to complete successfully
  await deletePromise;

  // Note: The caller should use expect().not.toBeVisible() with a sufficient timeout
  // to wait for React Query cache invalidation and UI re-render.
  // Do NOT add a fixed timeout here - it's unreliable across different environments.
}

/**
 * Click an ion-select and wait for the alert dialog to appear.
 * Ionic's ion-select renders options in an ion-alert overlay.
 * Includes a brief stabilization wait for Ionic's shadow DOM.
 */
export async function clickIonSelectAndWaitForDialog(
  page: Page,
  select: Locator,
  timeout = 5000,
): Promise<Locator> {
  // Wait for select to be visible
  await expect(select).toBeVisible({ timeout });

  // Brief wait for Ionic shadow DOM to be ready (ion-select needs this)
  await page.waitForTimeout(300);

  // Click the select
  await select.click();

  // Wait for alert dialog (filter out hidden overlays)
  const alertDialog = page.locator('ion-alert:not(.overlay-hidden)');

  // Try to wait for dialog, retry click if needed (Firefox sometimes misses first click)
  try {
    await expect(alertDialog).toBeVisible({ timeout: 2000 });
  } catch {
    // Retry click with force option
    await select.click({ force: true });
    await expect(alertDialog).toBeVisible({ timeout });
  }

  return alertDialog;
}

/**
 * Click an Ionic segment button and verify it becomes selected.
 * Ionic's ion-segment-button has shadow DOM that can cause click issues in Firefox.
 * This helper uses dispatchEvent for reliable triggering and verifies selection.
 *
 * Note: Ionic uses 'segment-button-checked' class for selection state, not aria-selected.
 */
export async function clickIonSegmentButton(
  segmentButton: Locator,
  timeout = 5000,
): Promise<void> {
  // Wait for segment button to be visible
  await expect(segmentButton).toBeVisible({ timeout });

  // Brief stabilization for Ionic's shadow DOM
  await segmentButton.page().waitForTimeout(100);

  // Try standard click first
  await segmentButton.click();

  // Check if it became selected (Ionic uses 'segment-button-checked' class)
  try {
    await expect(segmentButton).toHaveClass(/segment-button-checked/, {
      timeout: 1000,
    });
  } catch {
    // Firefox sometimes needs dispatchEvent instead of click
    await segmentButton.dispatchEvent('click');
    await segmentButton.page().waitForTimeout(200);

    // Still not selected? Try force click as last resort
    try {
      await expect(segmentButton).toHaveClass(/segment-button-checked/, {
        timeout: 1000,
      });
    } catch {
      await segmentButton.click({ force: true });
      await expect(segmentButton).toHaveClass(/segment-button-checked/, {
        timeout,
      });
    }
  }
}

/**
 * Wait for AG Grid to finish loading/rendering.
 * Waits for loading overlay to disappear and rows to be present.
 */
export async function waitForGridToLoad(
  grid: Locator,
  timeout = 10000,
): Promise<void> {
  // Wait for any loading overlay to disappear
  const loadingOverlay = grid.locator('.ag-overlay-loading-wrapper');
  await expect(loadingOverlay).not.toBeVisible({ timeout });

  // Wait for the grid body viewport to be visible
  const viewport = grid.locator('.ag-body-viewport');
  await expect(viewport).toBeVisible({ timeout });
}

/**
 * Wait for a modal to be fully interactive after appearing.
 * Ionic modals need a moment to complete their enter animation.
 * Includes a brief stabilization wait for Ionic's animation.
 */
export async function waitForModalInteractive(
  modal: Locator,
  timeout = 5000,
): Promise<void> {
  // Wait for modal to be visible
  await expect(modal).toBeVisible({ timeout });

  // Brief wait for Ionic modal animation to complete and form to be interactive
  await modal.page().waitForTimeout(300);
}

/**
 * Click a selection trigger (custom dropdown) and select an option from the modal.
 * The app uses SelectionModal components instead of ion-select.
 *
 * @param page - Playwright page
 * @param triggerText - Text displayed in the trigger (e.g., "Select category")
 * @param optionPattern - Regex pattern to match the option to select
 * @param parentModal - Optional parent modal to scope the trigger search
 */
export async function selectFromSelectionModal(
  page: Page,
  triggerText: string,
  optionPattern: RegExp,
  parentModal?: Locator,
): Promise<void> {
  const container = parentModal || page;

  // Find the selection trigger by its text
  const trigger = container
    .locator('.selection-trigger, [class*="selection-trigger"]')
    .filter({ hasText: triggerText });

  // Wait for trigger to be visible and click it
  await expect(trigger).toBeVisible({ timeout: 5000 });
  await trigger.click();

  // Wait for the selection modal to appear
  // The SelectionModal has class 'selection-modal'
  const selectionModal = page.locator('ion-modal.selection-modal').last();
  await expect(selectionModal).toBeVisible({ timeout: 5000 });

  // Brief wait for modal animation
  await page.waitForTimeout(300);

  // Find and click the option matching the pattern
  const option = selectionModal
    .locator('ion-item')
    .filter({ hasText: optionPattern })
    .first();
  await expect(option).toBeVisible({ timeout: 5000 });
  await option.click();

  // Wait for modal to close
  await expect(selectionModal).not.toBeVisible({ timeout: 5000 });
}

/**
 * Scroll a virtualized AG Grid until a row matching the text is rendered,
 * starting from the top. AG Grid only mounts rows near the viewport, so
 * plain locators cannot find rows outside the rendered window.
 * Returns the row locator; throws if the bottom is reached without a match.
 */
export async function scrollGridUntilRowVisible(
  grid: Locator,
  rowText: string | RegExp,
  timeout = 20000,
): Promise<Locator> {
  const viewport = grid.locator('.ag-body-viewport').first();
  const row = grid.locator('.ag-row').filter({ hasText: rowText }).first();
  const page = grid.page();
  const deadline = Date.now() + timeout;

  await expect(viewport).toBeVisible({ timeout: 15000 });
  // Best-effort reset to top; the grid can re-render and detach the
  // viewport between calls (notably on mobile WebKit), so never let a
  // transient stale-element error abort the scroll.
  await viewport
    .evaluate((el) => {
      el.scrollTop = 0;
    })
    .catch(() => {});
  // Half-viewport steps: full-viewport jumps can outpace AG Grid's row
  // mounting and skip past the target between visibility checks
  const wheelStep =
    (await viewport
      .evaluate((el) => Math.max(120, Math.floor(el.clientHeight / 2)))
      .catch(() => 0)) || 300;

  // Real wheel events page infinite-scroll grids in on AG Grid's
  // bodyScrollEnd, which programmatic scrollTop alone does not reliably
  // trigger. page.mouse.wheel is unsupported in mobile WebKit, so fall
  // back to a synthetic WheelEvent + scroll dispatch there.
  let canMouseWheel = true;
  try {
    await viewport.hover();
  } catch {
    canMouseWheel = false;
  }
  const scrollStep = async () => {
    if (canMouseWheel) {
      try {
        await page.mouse.wheel(0, wheelStep);
        return;
      } catch {
        canMouseWheel = false;
      }
    }
    await viewport.evaluate((el, step) => {
      el.scrollTop += step;
      el.dispatchEvent(
        new WheelEvent('wheel', { deltaY: step, bubbles: true }),
      );
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    }, wheelStep);
  };

  const measure = () =>
    viewport
      .evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight }))
      .catch(() => null); // viewport detached mid-render; treat as "changed"

  while (Date.now() < deadline) {
    if (await row.isVisible().catch(() => false)) {
      await row.scrollIntoViewIfNeeded().catch(() => {});
      return row;
    }
    const before = await measure();
    await scrollStep().catch(() => {});
    // Give AG Grid a beat to mount the newly scrolled-in rows
    await page.waitForTimeout(250);
    const after = await measure();
    if (!before || !after) continue; // a re-render churned the viewport; retry
    if (after.top === before.top && after.height === before.height) {
      // Bottom reached: row mounting can lag the scroll, and infinite-scroll
      // grids may still be loading their next page, so check patiently
      // before giving up. (scrollHeight growth only happens for
      // infinite-scroll loads; virtualized grids keep it constant.)
      try {
        await expect(row).toBeVisible({ timeout: 4000 });
        await row.scrollIntoViewIfNeeded().catch(() => {});
        return row;
      } catch {
        // One more pass in case an infinite-scroll page landed late and
        // grew the grid below the current position
        const grewLate = await viewport
          .evaluate(
            (el, initialHeight) => el.scrollHeight > initialHeight,
            before.height,
          )
          .catch(() => false);
        if (!grewLate) {
          throw new Error(
            `Row matching ${rowText} not found in grid after scrolling to bottom`,
          );
        }
      }
    }
  }
  throw new Error(
    `Row matching ${rowText} not found in grid within ${timeout}ms`,
  );
}

/**
 * Open the Edit Budget dialog for a budget by name from the Budgets page:
 * navigate, wait for the grid, scroll the named row into view, select it,
 * press the toolbar's Edit Budget (enabled only once the selection has
 * registered and only for owners) and wait for the modal to be interactive.
 * Returns the modal locator.
 */
export async function openBudgetEditDialog(
  page: Page,
  budgetName: string | RegExp,
): Promise<Locator> {
  await page.goto('/tracker/budgets');
  await waitForAppReady(page);
  const grid = page.getByTestId('budgets-data-grid');
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, budgetName);
  await clickGridRow(row);
  const edit = page.getByRole('button', { name: 'Edit Budget', exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  return modal;
}

/**
 * Assert a row is nowhere in a (virtualized, possibly infinite-scroll)
 * grid by scrolling through it top to bottom.
 */
export async function expectGridRowAbsent(
  grid: Locator,
  rowText: string | RegExp,
  timeout = 15000,
): Promise<void> {
  let found = false;
  try {
    await scrollGridUntilRowVisible(grid, rowText, timeout);
    found = true;
  } catch {
    // not found anywhere - expected
  }
  expect(found, `row "${rowText}" should not be in the grid`).toBe(false);
}

/**
 * Select a planner event row by its display name.
 * Scrolls the virtualized grid to the row and uses clickGridRow for
 * reliable selection.
 */
export async function selectPlannerEventRow(
  page: Page,
  eventName: string | RegExp,
  timeout = 20000,
): Promise<Locator> {
  const grid = page.locator('.ag-root-wrapper').first();
  const row = await scrollGridUntilRowVisible(grid, eventName, timeout);
  await clickGridRow(row);
  return row;
}

/**
 * Click a toolbar action by its accessible name, transparently handling the
 * EBToolbar overflow: on narrow viewports (mobile projects) secondary
 * actions collapse into a "More options" menu, so a direct button click
 * finds nothing. Tries the visible toolbar button first, then falls back to
 * opening "More options" and clicking the matching overflow item.
 */
export async function clickToolbarAction(
  page: Page,
  name: string,
  timeout = 10000,
): Promise<void> {
  const directButton = page
    .getByRole('button', { name, exact: true })
    .filter({ visible: true })
    .first();
  const moreButton = page
    .getByRole('button', { name: /More options/i })
    .filter({ visible: true })
    .first();

  // WAIT FOR THE TOOLBAR TO HAVE DECIDED before choosing a path. EBToolbar
  // measures its own width and only then collapses actions into the overflow,
  // and that measurement is not synchronous with the first render. This used to
  // be a bare `directButton.isVisible()`, a point-in-time check with no wait:
  // called a frame too early it saw nothing, fell through to the overflow, and
  // failed there for an action that was about to appear as a direct button. It
  // passed alone and failed in a full run, which is what a render race looks
  // like. Waiting for EITHER control to be visible lets the toolbar settle
  // without adding a fixed sleep, and without assuming which layout wins.
  await expect(directButton.or(moreButton).first()).toBeVisible({ timeout });

  if (await directButton.isVisible().catch(() => false)) {
    await directButton.click({ timeout });
    return;
  }

  // Collapsed into the overflow menu
  await expect(moreButton).toBeVisible({ timeout });
  await moreButton.click();
  const overflowItem = page
    .locator('ion-item')
    .filter({ hasText: name })
    .filter({ visible: true })
    .first();
  await expect(overflowItem).toBeVisible({ timeout });
  await overflowItem.click();
}

/**
 * Resolve the currently selected planner event via the toolbar button.
 * Handles the optional "No Transactions Recorded" confirmation (shown for
 * tracking-enabled items with no recorded transactions) by choosing
 * "Resolve Anyway". Waits for the resolve-event POST to succeed.
 */
export async function resolveSelectedEvent(
  page: Page,
  timeout = 15000,
): Promise<void> {
  const resolvePromise = page.waitForResponse(
    (response) =>
      /\/api\/budgets\/[^/]+\/flows\/[^/]+\/resolve-event/.test(
        response.url(),
      ) &&
      response.request().method() === 'POST' &&
      response.status() >= 200 &&
      response.status() < 300,
    { timeout },
  );

  await clickToolbarAction(page, 'Resolve Event');

  // Tracking-enabled items with no transactions show a confirmation modal
  const resolveAnyway = page.getByRole('button', { name: 'Resolve Anyway' });
  try {
    await resolveAnyway.click({ timeout: 2000 });
  } catch {
    // No confirmation modal - resolve fired directly
  }

  await resolvePromise;
}

/**
 * Resolve a planner event by name: select its row, then resolve it.
 * The page must already be on the Planner tab.
 */
export async function resolveEvent(
  page: Page,
  eventName: string,
): Promise<void> {
  await selectPlannerEventRow(page, eventName);
  await resolveSelectedEvent(page);
}

/**
 * Undo a history entry by name from the History tab: select its row, click
 * the toolbar Undo action, confirm the dialog, and wait for the undo API
 * call to succeed. The page must already be on the History tab.
 *
 * @param reverseBalance - When false, unchecks "Reverse Balance Change"
 *   before confirming (only present for resolved, non-archived entries).
 */
export async function undoHistoryItem(
  page: Page,
  historyName: string,
  reverseBalance = true,
  timeout = 15000,
): Promise<void> {
  const grid = page.locator('.ag-root-wrapper').first();
  const row = await scrollGridUntilRowVisible(grid, historyName, timeout);
  await clickGridRow(row);

  await page.getByRole('button', { name: 'Undo Action' }).click();

  const dialog = page.locator('ion-modal').filter({ hasText: /^Undo/ }).last();
  await waitForModalInteractive(dialog);

  if (!reverseBalance) {
    const toggle = dialog.locator('ion-toggle');
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
    }
  }

  const undoPromise = page.waitForResponse(
    (response) =>
      /\/api\/budgets\/[^/]+\/history\/[^/]+\/undo/.test(response.url()) &&
      response.status() >= 200 &&
      response.status() < 300,
    { timeout },
  );
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await undoPromise;
}

/**
 * Perform a save action and wait for the API response.
 * More deterministic than just waiting for modal to close.
 * Tries multiple click methods for cross-browser compatibility.
 *
 * @param page - Playwright page
 * @param modal - The modal containing the save button
 * @param entityType - Entity being saved (for matching the API endpoint)
 */
export async function clickSaveAndWaitForResponse(
  page: Page,
  modal: Locator,
  entityType: 'budget' | 'account' | 'categor' | 'flow' | 'support',
  timeout = 10000,
): Promise<void> {
  const saveButton = modal.getByRole('button', { name: 'Save', exact: true });

  // First wait for button to exist in DOM (mobile-safari renders modal content slower)
  await expect(saveButton).toBeAttached({ timeout: 5000 });

  // Then wait for it to be enabled (form validation may be async)
  await expect(saveButton).toBeEnabled({ timeout: 5000 });

  // Brief stabilization - Ionic modals need time after form changes
  await page.waitForTimeout(300);

  // Listen for any POST/PUT/PATCH response to the entity endpoint (success or error)
  // This helps diagnose issues where the API returns an error status
  const savePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/') &&
      response.url().includes(entityType) &&
      (response.request().method() === 'POST' ||
        response.request().method() === 'PUT' ||
        response.request().method() === 'PATCH'),
    { timeout },
  );

  // Try multiple click strategies for cross-browser compatibility
  // Firefox has issues with Ionic's shadow DOM buttons
  try {
    // Use JavaScript click which bypasses all event interception issues
    await saveButton.evaluate((el: HTMLElement) => el.click());
  } catch {
    // Fallback to Playwright click with force
    await saveButton.click({ force: true });
  }

  const response = await savePromise;

  // If response is an error, throw with details for debugging
  if (response.status() >= 400) {
    const body = await response
      .text()
      .catch(() => 'Unable to read response body');
    throw new Error(
      `API request failed with status ${response.status()}: ${response.url()}\n` +
        `Response: ${body.substring(0, 500)}`,
    );
  }
}

/**
 * Scroll an `ion-content` to its TRUE end and return it.
 *
 * The scroller lives in shadow DOM, so this goes through the element's own
 * API; it repeats until the position and the extent both stop moving,
 * because a list that loads more on reaching the bottom grows as it goes.
 * `content` scopes it (the app shell has more than one ion-content; stacked
 * pages are display:none, so the visible last one is the page's by default).
 */
export async function scrollIonContentToEnd(
  page: Page,
  content: Locator = page
    .locator('ion-content')
    .filter({ visible: true })
    .last(),
  timeout = 15000,
): Promise<Locator> {
  await expect(content).toBeVisible({ timeout });
  const deadline = Date.now() + timeout;
  let last = '';
  let stable = 0;
  while (Date.now() < deadline && stable < 2) {
    const now = await content.evaluate(async (el) => {
      const ion = el as HTMLIonContentElement;
      await ion.scrollToBottom(0);
      const s = await ion.getScrollElement();
      return `${s.scrollTop}/${s.scrollHeight}`;
    });
    await page.waitForTimeout(200);
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
  return content;
}
