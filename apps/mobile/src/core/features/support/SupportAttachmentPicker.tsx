import React from 'react';
import { IonButton, IonNote, IonSpinner } from '@ionic/react';
import { closeOutline, imageOutline } from 'ionicons/icons';
import FieldLabel from '@/core/components/FieldLabel';
import { Icon } from '@/core/components/Icon';
import type { UseSupportAttachmentsResult } from './hooks/useSupportAttachments';
import { SUPPORT_STRINGS } from './supportStrings';
import './SupportAttachmentPicker.scss';

/**
 * The screenshot strip of a support message (support modal A2, R7 / S11):
 * one thumbnail per pick with its own state (uploading, ready, or the R13
 * line with Retry when the body is still usable), a remove control on each,
 * and the Add button while a slot is free. The state and the uploads live in
 * `useSupportAttachments`; this renders them, so the modal and the thread
 * composer share one strip. Both hosts place it in an `eb-form` row, so its
 * label is the shared `FieldLabel` and its Add button is a full-size outline
 * button like the rest of the form (R016).
 */
interface SupportAttachmentPickerProps {
  attachments: UseSupportAttachmentsResult;
  /** While the form is submitting: no pick, remove or retry. */
  disabled?: boolean;
}

const SupportAttachmentPicker: React.FC<SupportAttachmentPickerProps> = ({
  attachments,
  disabled = false,
}) => {
  const { drafts, canAddMore, pick, remove, retry } = attachments;
  const { modal } = SUPPORT_STRINGS;

  return (
    <div className="support-attachment-picker">
      <FieldLabel label={modal.screenshotsLabel} stacked />
      {drafts.length > 0 && (
        <ul className="support-attachment-picker__list">
          {drafts.map((draft) => (
            <li
              key={draft.localId}
              className={`support-attachment-picker__item is-${draft.status}`}
              data-testid="support-attachment"
              data-status={draft.status}
            >
              <div className="support-attachment-picker__thumb">
                {draft.previewUrl ? (
                  <img src={draft.previewUrl} alt={modal.screenshotAlt} />
                ) : null}
                {draft.status === 'uploading' && (
                  <IonSpinner
                    name="crescent"
                    className="support-attachment-picker__spinner"
                    aria-label={modal.uploading}
                  />
                )}
              </div>
              {draft.status === 'error' && (
                <IonNote
                  color="danger"
                  className="support-attachment-picker__error"
                >
                  {draft.errorMessage}
                </IonNote>
              )}
              <div className="support-attachment-picker__actions">
                {draft.status === 'error' && draft.canRetry && (
                  <IonButton
                    size="small"
                    fill="clear"
                    disabled={disabled}
                    onClick={() => void retry(draft.localId)}
                  >
                    {modal.retryUpload}
                  </IonButton>
                )}
                <IonButton
                  size="small"
                  fill="clear"
                  color="medium"
                  disabled={disabled}
                  aria-label={modal.removeScreenshot}
                  onClick={() => remove(draft.localId)}
                >
                  <Icon ionIcon={closeOutline} />
                </IonButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {canAddMore && (
        <IonButton
          fill="outline"
          disabled={disabled}
          onClick={() => void pick()}
        >
          <Icon ionIcon={imageOutline} slot="start" />
          {modal.addScreenshot}
        </IonButton>
      )}
    </div>
  );
};

export default SupportAttachmentPicker;
