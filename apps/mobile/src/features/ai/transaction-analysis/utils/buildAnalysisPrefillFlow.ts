import { DateUtils } from '@my-eb-app/shared';
import type { AnalysisFrequency } from '@my-eb-app/shared';
import type {
  Account,
  Category,
  Flow,
} from '@my-eb-app/shared/types/budget-tracker';
import { frequencyToSchedule } from './frequencyToSchedule';

/**
 * The fields a Compare Budget row contributes to a new flow. Both row kinds
 * satisfy it structurally: a stream suggestion (`AnalysisNewFlow`, which also
 * carries `pld` and `rng`) and a payment seen once (`AnalysisFirstOccurrence`).
 */
export interface AnalysisPrefillSuggestion {
  nm: string;
  bnk?: string;
  act: string; // Account NAME, resolved to an id here
  cat?: string; // Category NAME, resolved to an id here
  amt: number; // Cents
  typ: 'I' | 'E';
  pld?: string; // Plaid stream id (stream suggestions only)
  rng?: boolean;
}

export interface BuildAnalysisPrefillFlowInput {
  suggestion: AnalysisPrefillSuggestion;
  /** Required: there is no default cadence (a guessed "monthly" is wrong). */
  freq: AnalysisFrequency;
  /**
   * YYYY-MM-DD date the payment was seen. When given, the schedule's weekday
   * or day of month comes from it (see frequencyToSchedule).
   */
  anchorDate?: string;
  budgetId: string;
  accounts: Account[];
  categories: Category[];
  today?: Date;
}

/**
 * Find a category by name across the (potentially nested) category tree,
 * matching the flow's type so an income flow never lands in an expense
 * category of the same name.
 */
function findCategoryId(
  categories: Category[],
  name: string | undefined,
  typ: 'I' | 'E',
): string {
  if (!name) return '';
  const search = (cats: Category[]): Category | undefined => {
    for (const c of cats) {
      if (c.nm === name && c.typ === typ) return c;
      const fromChild = c.children ? search(c.children) : undefined;
      if (fromChild) return fromChild;
    }
    return undefined;
  };
  return search(categories)?.id || '';
}

/**
 * Build the unsaved Flow that FlowEditModal opens with when the user clicks
 * "Add" on any Compare Budget row. ONE builder for stream suggestions and for
 * payments seen once, so the two lists cannot drift in how they name,
 * account, categorize or schedule a new flow.
 *
 * The flow has `id: ''`: FlowEditModal treats it as a new flow and saves it
 * only when the user presses Save. Building it never saves anything.
 */
export function buildAnalysisPrefillFlow({
  suggestion,
  freq,
  anchorDate,
  budgetId,
  accounts,
  categories,
  today = new Date(),
}: BuildAnalysisPrefillFlowInput): Flow {
  const anchor = anchorDate ? DateUtils.toDateAtNoon(anchorDate) : undefined;
  const schedule = frequencyToSchedule(freq, suggestion.amt, today, anchor);
  const accountId = accounts.find((a) => a.nm === suggestion.act)?.id || '';

  // Safe: Flow's `category` and `account` are runtime-only objects that the
  // edit dialog resolves from the `cat` and `act` ids; an unsaved prefill
  // has neither, and nothing reads them before the dialog does.
  return {
    id: '',
    bgt: budgetId,
    nm: suggestion.nm,
    des: '',
    act: accountId,
    cat: findCategoryId(categories, suggestion.cat, suggestion.typ),
    auto: false,
    sort: 0,
    bnk: suggestion.bnk,
    plaidStreamId: suggestion.pld,
    prg: suggestion.rng,
    rng: suggestion.rng,
    upd: new Date().toISOString(),
    sch: [{ id: '', ...schedule }],
  } as Flow;
}
