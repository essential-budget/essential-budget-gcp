/**
 * ErrorLogDetailModal - the detail dialog for one in-app error log entry.
 *
 * Opened from an `ErrorLogItem` in the notifications dialog (a stacked modal,
 * the way edit modals stack their delete confirmation). Shows when the error
 * happened, the FULL toast message (R5: the toast bounds a long quoted name to
 * one line; this is where the user reads what it cut), a "Details" block only
 * when the entry carries technical detail, the optional note field, and the
 * Report Error button.
 *
 * Reporting (R6, R7): the button POSTs the entry and the note through
 * `errorReportApi.report` inside `useApiRequest().request(...)`, marks the
 * entry reported in the store on success, and is guarded by a synchronous
 * in-flight ref so a second tap before the first resolves does nothing. Once
 * reported the button reads "Reported <time ago>" and stays disabled; a failed
 * report leaves the entry unreported so the user can retry (the failure toast
 * is a danger toast and is itself recorded in the log).
 *
 * The entry is PINNED by the panel (the object, not an id looked up on every
 * render): the log is bounded, so a new danger toast can evict the entry being
 * viewed, and that must neither close the dialog nor lose the typed note. The
 * dialog reads `reportedAt` from the live store entry while the log still
 * holds it, else from the pinned copy plus its own report outcome
 * (`markErrorReported` is a no-op for an evicted id). A typed, unsent note is
 * guarded by the repo's discard confirm (`canDismiss`); an empty note or a
 * reported entry dismisses freely.
 *
 * Design: docs/core-platform/features/error-log/client-log.md ("The panel",
 * "Reporting").
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IonButton,
  IonItem,
  IonList,
  IonNote,
  IonTextarea,
} from '@ionic/react';
import {
  alertCircleOutline,
  checkmarkCircleOutline,
  sendOutline,
} from 'ionicons/icons';
import { FRONTEND_ERROR_NOTE_MAX } from '@my-eb-app/shared/schemas';
import { DateUtils } from '@my-eb-app/shared';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { Icon } from '@/core/components/Icon';
import LegalText from '@/core/components/LegalText';
import { useConfirmDiscard } from '@/core/contexts/DiscardDialogContext';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import {
  formatTimeAgo,
  timeAgoIcon,
} from '@/core/features/notifications/utils/notificationPresentation';
import { errorReportApi } from '@/services/api/entities/ErrorReportApiService';
import { useErrorLog } from '../hooks/useErrorLog';
import { markErrorReported, type ErrorLogEntry } from '../store/errorLog.store';
import './ErrorLogDetailModal.scss';

/** The note field's label; also its accessible name. No em dashes. */
export const ERROR_NOTE_LABEL =
  'What were you doing when this happened? (optional)';

interface ErrorLogDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The entry to show, pinned by the panel; `null` while nothing is selected. */
  entry: ErrorLogEntry | null;
}

interface ErrorReportSectionProps {
  entry: ErrorLogEntry;
  /**
   * Tells the dialog whether closing now would discard a typed, unsent note
   * (the `canDismiss` guard lives on the layout, which is the parent of this
   * keyed section).
   */
  onUnsentNoteChange: (hasUnsentNote: boolean) => void;
}

/** The dialog's time line: `"4 minutes ago (Aug 23, 2026, 10:42 AM)"`. */
function happenedAt(at: string): string {
  const date = new Date(at);
  return `${formatTimeAgo(date)} (${DateUtils.formatDateTime(date)})`;
}

/** "Report Error" / "Reporting..." / "Reported <time ago>" (R7). */
function reportButtonLabel(
  reportedAt: string | null,
  isReporting: boolean,
): string {
  if (reportedAt !== null) {
    return `Reported ${formatTimeAgo(new Date(reportedAt))}`;
  }
  return isReporting ? 'Reporting...' : 'Report Error';
}

/**
 * The note field and the Report Error button for ONE entry. Rendered with
 * `key={entry.id}` by the dialog, so the typed note, the in-flight state and
 * the report outcome belong to the entry they were typed for and start fresh
 * for the next one.
 */
const ErrorReportSection: React.FC<ErrorReportSectionProps> = ({
  entry,
  onUnsentNoteChange,
}) => {
  const { request } = useApiRequest();
  const [note, setNote] = useState('');
  const [isReporting, setIsReporting] = useState(false);
  // The dialog's own report outcome: `markErrorReported` is a no-op once the
  // bounded log has evicted this entry, so the label and the guard cannot rely
  // on the store alone.
  const [reportedHereAt, setReportedHereAt] = useState<string | null>(null);
  // Synchronous guard (a ref, not state): two taps in the same tick both see
  // `isReporting === false`, and the second must still do nothing (R7).
  const inFlightRef = useRef(false);
  // `reportedAt` from the live entry while the log still holds it (so the
  // label flips the moment the store marks it), else from the pinned copy,
  // else this dialog's own outcome.
  const errors = useErrorLog();
  const liveEntry = errors.find((candidate) => candidate.id === entry.id);
  const reportedAt =
    liveEntry?.reportedAt ?? entry.reportedAt ?? reportedHereAt;
  const reported = reportedAt !== null;

  useEffect(() => {
    onUnsentNoteChange(note.trim().length > 0 && !reported);
    return () => onUnsentNoteChange(false);
  }, [note, reported, onUnsentNoteChange]);

  const handleReport = async (): Promise<void> => {
    if (inFlightRef.current || reported) return;
    inFlightRef.current = true;
    setIsReporting(true);
    await request((opts) => errorReportApi.report(entry, note, opts), {
      context: 'report error',
      successMessage: 'Error reported',
      onSuccess: () => {
        markErrorReported(entry.id);
        setReportedHereAt(new Date().toISOString());
      },
      onSettled: () => {
        inFlightRef.current = false;
        setIsReporting(false);
      },
    });
  };

  return (
    <>
      <IonList inset={true} className="error-log-detail__note">
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel label={ERROR_NOTE_LABEL} stacked />
            <IonTextarea
              className="no-underline"
              autoGrow
              rows={3}
              maxlength={FRONTEND_ERROR_NOTE_MAX}
              counter
              value={note}
              onIonInput={(e) => setNote(e.detail.value ?? '')}
              disabled={isReporting || reported}
              aria-label={ERROR_NOTE_LABEL}
            />
          </div>
        </IonItem>
      </IonList>

      <div className="modal-action-buttons">
        <IonButton
          onClick={() => void handleReport()}
          disabled={isReporting || reported}
          data-testid="error-log-report-button"
        >
          <Icon
            slot="start"
            ionIcon={reported ? checkmarkCircleOutline : sendOutline}
          />
          {reportButtonLabel(reportedAt, isReporting)}
        </IonButton>
      </div>
    </>
  );
};

const ErrorLogDetailModal: React.FC<ErrorLogDetailModalProps> = ({
  isOpen,
  onClose,
  entry,
}) => {
  // Show the pinned entry whenever there is one (synchronously, so a newly
  // selected entry never flashes a previous one), and keep the last entry
  // only through the dismiss animation: the parent clears its selection on
  // close, and a dialog that blanked mid-animation would flash.
  const [lastShown, setLastShown] = useState<ErrorLogEntry | null>(entry);
  useEffect(() => {
    if (entry !== null) setLastShown(entry);
  }, [entry]);
  const shown = entry ?? lastShown;

  // Discard guard: Close, backdrop and swipe ask before dropping a typed,
  // unsent note (the repo's one ConfirmDiscardDialog, through the context);
  // an empty note or a reported entry dismisses freely.
  const askDiscard = useConfirmDiscard();
  const [hasUnsentNote, setHasUnsentNote] = useState(false);
  const canDismiss = useCallback(async (): Promise<boolean> => {
    if (!hasUnsentNote) return true;
    return askDiscard();
  }, [hasUnsentNote, askDiscard]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Error details"
      className="error-log-detail-modal"
      canDismiss={canDismiss}
    >
      {shown !== null && (
        <div className="error-log-detail">
          <div className="error-log-detail__head">
            <Icon
              ionIcon={alertCircleOutline}
              className="error-log-detail__icon"
            />
            <div className="error-log-detail__heading">
              <p
                className="error-log-detail__message"
                data-testid="error-log-detail-message"
              >
                {shown.message}
              </p>
              <IonNote className="error-log-detail__time">
                <Icon ionIcon={timeAgoIcon} size="0.85rem" />
                <LegalText>{happenedAt(shown.at)}</LegalText>
              </IonNote>
            </div>
          </div>

          {shown.detail !== null && (
            <section className="error-log-detail__details">
              <h3 className="error-log-detail__label">Details</h3>
              <pre
                className="error-log-detail__pre"
                data-testid="error-log-detail-detail"
              >
                {shown.detail}
              </pre>
            </section>
          )}

          <ErrorReportSection
            key={shown.id}
            entry={shown}
            onUnsentNoteChange={setHasUnsentNote}
          />
        </div>
      )}
    </StandardModalLayout>
  );
};

export default ErrorLogDetailModal;
