import { fetchWithAuth } from '@/services/api/fetchWithAuth';

/**
 * Identifies a Plaid account by its Plaid account ID and the user-facing names
 * needed to match it back to a budget account once the budget exists.
 */
export interface PlaidAccountInfo {
  plaidAccountId: string;
  accountName: string;
  institutionName: string | null;
}

/**
 * Links Plaid accounts to newly created budget accounts by matching names (case-insensitive).
 * This enables automatic account mapping when doing transaction matching later.
 * Failures are logged but do not throw — budget creation should not fail due to linking errors.
 */
export async function linkPlaidAccountsToBudget(
  budgetId: string,
  plaidAccounts: PlaidAccountInfo[],
): Promise<void> {
  if (plaidAccounts.length === 0) return;

  try {
    const response = await fetchWithAuth(`/api/budgets/${budgetId}/accounts`);
    if (!response.ok) {
      console.warn('[Plaid] Failed to fetch budget accounts for linking');
      return;
    }

    const budgetAccounts: Array<{ id: string; nm: string }> =
      await response.json();

    for (const plaidAccount of plaidAccounts) {
      const matchingBudgetAccount = budgetAccounts.find(
        (ba) => ba.nm.toLowerCase() === plaidAccount.accountName.toLowerCase(),
      );

      if (matchingBudgetAccount) {
        try {
          const linkResponse = await fetchWithAuth(
            `/api/plaid/accounts/${plaidAccount.plaidAccountId}/link`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                budgetAccountId: matchingBudgetAccount.id,
              }),
            },
          );

          if (linkResponse.ok) {
            console.log(
              `[Plaid] Linked account "${plaidAccount.accountName}" to budget account "${matchingBudgetAccount.nm}"`,
            );
          }
        } catch (linkErr) {
          console.warn('[Plaid] Failed to link account:', linkErr);
        }
      }
    }
  } catch (err) {
    console.warn('[Plaid] Error during account linking:', err);
  }
}
