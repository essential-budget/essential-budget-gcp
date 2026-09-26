import React, { useMemo, useState } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonListHeader,
  IonNote,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import {
  DateUtils,
  NumberUtils,
  FIRST_OCCURRENCE_WINDOW_DAYS,
  MAX_FIRST_OCCURRENCES,
} from '@my-eb-app/shared';
import type {
  AnalysisFirstOccurrence,
  AnalysisFrequency,
} from '@my-eb-app/shared';
import type { Account, Category } from '@my-eb-app/shared/types/budget-tracker';
import { buildAnalysisPrefillFlow } from '../utils/buildAnalysisPrefillFlow';

/**
 * The cadences a user can pick for a payment seen once, in the order the
 * select lists them. Typed against the analysis frequency enum so a new
 * frequency cannot be added to the schema without a label here.
 */
const CADENCE_LABELS = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  semi_monthly: 'Twice a month',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annually: 'Yearly',
} satisfies Record<AnalysisFrequency, string>;

// Safe: Object.keys widens to string[], but CADENCE_LABELS is a literal
// object checked by `satisfies` above, so its keys are exactly the enum.
const CADENCES = Object.keys(CADENCE_LABELS) as AnalysisFrequency[];

const isCadence = (value: unknown): value is AnalysisFrequency =>
  typeof value === 'string' && Object.hasOwn(CADENCE_LABELS, value);

const noteStyle = {
  padding: '0 16px 8px',
  display: 'block',
  fontSize: '0.8rem',
} as const;

interface FirstOccurrenceSectionProps {
  /** The rows still visible (the parent owns dismissal). */
  candidates: AnalysisFirstOccurrence[];
  /** The analysis capped the list at MAX_FIRST_OCCURRENCES. */
  truncated: boolean;
  /** Hide one row for this session: after it is saved, or "Not recurring". */
  onDismiss: (txId: string) => void;
  accounts: Account[];
  categories: Category[];
  budgetId: string;
  currency: string;
}

/**
 * "Seen Once" group of the Compare Budget results (R004): bank payments seen
 * exactly once in the analysis window. The analysis cannot tell a one-off
 * from the first charge of a new bill, so the user chooses a cadence before
 * Add opens the flow dialog; there is deliberately no default cadence.
 *
 * Rendered after the other groups, as its own list, and mounted whether or
 * not any rows remain.
 *
 * Add opens FlowEditModal with a prefill and saves nothing itself: the
 * dialog's own Save is the only write. "Not recurring" only hides the row
 * for this session (nothing is stored).
 */
export function FirstOccurrenceSection({
  candidates,
  truncated,
  onDismiss,
  accounts,
  categories,
  budgetId,
  currency,
}: FirstOccurrenceSectionProps) {
  const [cadences, setCadences] = useState<Record<string, AnalysisFrequency>>(
    {},
  );
  const [editing, setEditing] = useState<{
    candidate: AnalysisFirstOccurrence;
    freq: AnalysisFrequency;
  } | null>(null);

  const prefillFlow = useMemo(
    () =>
      editing
        ? buildAnalysisPrefillFlow({
            suggestion: editing.candidate,
            freq: editing.freq,
            anchorDate: editing.candidate.date,
            budgetId,
            accounts,
            categories,
          })
        : undefined,
    [editing, budgetId, accounts, categories],
  );

  const handleCadenceChange = (txId: string, value: unknown) => {
    if (!isCadence(value)) return;
    setCadences((prev) => ({ ...prev, [txId]: value }));
  };

  const handleSaved = () => {
    if (editing) onDismiss(editing.candidate.txId);
    setEditing(null);
  };

  // The dialog stays mounted when the list empties: saving the last row
  // dismisses it while the dialog is still closing.
  return (
    <>
      {candidates.length > 0 && (
        <IonList>
          <IonListHeader>
            <IonLabel>Seen Once</IonLabel>
          </IonListHeader>
          <IonNote style={noteStyle}>
            These were seen only once in the last {FIRST_OCCURRENCE_WINDOW_DAYS}{' '}
            days and may not repeat. Choose how often one repeats to add it.
          </IonNote>
          {truncated && (
            <IonNote style={noteStyle}>
              Showing the {MAX_FIRST_OCCURRENCES} most recent.
            </IonNote>
          )}
          {candidates.map((candidate) => {
            const cadence = cadences[candidate.txId];
            return (
              <IonItem key={`once-${candidate.txId}`}>
                <IonLabel>
                  <h2>{candidate.nm}</h2>
                  <p>
                    {NumberUtils.formatCurrency(candidate.amt, currency)}
                    {candidate.typ === 'I' ? ' · Income' : ''}
                    {' · '}
                    {DateUtils.formatDate(
                      DateUtils.toDateAtNoon(candidate.date),
                    )}
                  </p>
                  <p style={{ fontSize: '0.75rem' }}>{candidate.act}</p>
                  <IonSelect
                    aria-label={`How often does ${candidate.nm} repeat?`}
                    placeholder="How often?"
                    interface="popover"
                    value={cadence}
                    onIonChange={(e) =>
                      handleCadenceChange(candidate.txId, e.detail.value)
                    }
                  >
                    {CADENCES.map((freq) => (
                      <IonSelectOption key={freq} value={freq}>
                        {CADENCE_LABELS[freq]}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                </IonLabel>
                <div slot="end" className="compare-budget-action-stack">
                  <IonButton
                    size="small"
                    fill="outline"
                    disabled={!cadence}
                    onClick={() =>
                      cadence && setEditing({ candidate, freq: cadence })
                    }
                  >
                    Add
                  </IonButton>
                  <IonButton
                    size="small"
                    fill="outline"
                    color="medium"
                    onClick={() => onDismiss(candidate.txId)}
                  >
                    Not recurring
                  </IonButton>
                </div>
              </IonItem>
            );
          })}
        </IonList>
      )}

      <FlowEditModal
        isOpen={!!editing}
        onClose={() => setEditing(null)}
        flow={prefillFlow}
        accounts={accounts}
        categories={categories}
        onSaved={handleSaved}
      />
    </>
  );
}
