import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonRadio,
  IonRadioGroup,
  IonTextarea,
} from '@ionic/react';
import { DateUtils } from '@my-eb-app/shared';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_PROVIDED_NAME_MAX,
  type CreateTicket,
  type SupportCategory,
} from '@my-eb-app/shared/schemas/support';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { getCurrentVersion } from '@/core/utils/VersionUtils';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import SupportAttachmentPicker from './SupportAttachmentPicker';
import { useSupportAttachments } from './hooks/useSupportAttachments';
import { supportApiService } from './services/SupportApiService';
import { SUPPORT_STRINGS } from './supportStrings';
import type { SupportModalOpenOptions } from './SupportModalContext';
import './SupportTicketModal.scss';

/**
 * The one "Send a message" form (support modal A2, R4 to R7, S3, S5, S11).
 *
 * Mounted once by `SupportModalProvider`, never rendered by a page. It sends
 * exactly `CreateTicketSchema`: the user's category, message and optional
 * name, plus the five facts the client knows (the originating route, the app
 * version, the platform, the locale and the timezone) which R5's disclosure
 * line tells the user about before they send.
 *
 * Save runs through `requestOrThrow` with `showErrorToast: false`, so a
 * refusal reaches `StandardModalLayout`'s handler and is toasted with the
 * `SupportApiError` message the R13 table already turned into user words.
 * Screenshots upload on pick (outside save, S5) through
 * `useSupportAttachments`; only their ids ride on the create.
 */
export interface SupportTicketModalProps {
  isOpen: boolean;
  /** What the caller preset when it opened the modal (category, route, callback). */
  preset: SupportModalOpenOptions;
  onClose: () => void;
}

const SupportTicketModal: React.FC<SupportTicketModalProps> = ({
  isOpen,
  preset,
  onClose,
}) => {
  const { requestOrThrow } = useApiRequest();
  const { present } = useAppToast();
  const attachments = useSupportAttachments();
  const { attachmentIds, isUploading, reset: resetAttachments } = attachments;

  const [category, setCategory] = useState<SupportCategory | null>(null);
  const [message, setMessage] = useState('');
  const [providedName, setProvidedName] = useState('');
  /** A prefill that lands after the user has typed must not overwrite them. */
  const nameEdited = useRef(false);

  // The facts R5 promises and R4 sends: read once, so the line the user sees
  // and the body the server gets cannot disagree.
  const clientFacts = useMemo(
    () => ({
      appVersion: getCurrentVersion(),
      platform: PlatformService.getPlatform(),
      locale: navigator.language,
      timezone: DateUtils.getDeviceTimezone(),
    }),
    [],
  );

  const presetCategory = preset.category;
  useEffect(() => {
    if (!isOpen) return;
    setCategory(presetCategory ?? null);
    setMessage('');
    setProvidedName('');
    nameEdited.current = false;
    resetAttachments();

    // The name is a convenience, not a prerequisite: the field is editable
    // at once and a failed prefill leaves it empty rather than blocking.
    let cancelled = false;
    void supportApiService.getProfile().then(
      (profile) => {
        if (cancelled || nameEdited.current || !profile.providedName) return;
        setProvidedName(profile.providedName);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, presetCategory, resetAttachments]);

  const trimmedMessage = message.trim();
  const canSave =
    category !== null && trimmedMessage.length > 0 && !isUploading;

  const handleSave = useCallback(async () => {
    if (!category) return;
    const trimmedName = providedName.trim();
    const body: CreateTicket = {
      category,
      message: trimmedMessage,
      ...(trimmedName ? { providedName: trimmedName } : {}),
      ...(preset.route ? { route: preset.route } : {}),
      appVersion: clientFacts.appVersion,
      platform: clientFacts.platform,
      locale: clientFacts.locale,
      timezone: clientFacts.timezone,
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    };
    const ticket = await requestOrThrow(
      (opts) => supportApiService.createTicket(body, opts),
      {
        context: 'send support message',
        showErrorToast: false,
        checkOffline: true,
      },
    );
    present({ message: SUPPORT_STRINGS.modal.sent, color: 'success' });
    preset.onCreated?.(ticket);
    onClose();
  }, [
    category,
    providedName,
    trimmedMessage,
    preset,
    clientFacts,
    attachmentIds,
    requestOrThrow,
    present,
    onClose,
  ]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={SUPPORT_STRINGS.modal.title}
      className="support-ticket-modal"
      onSave={handleSave}
      saveDisabled={!canSave}
      asyncTimeout={15000}
    >
      <div className="support-ticket-modal__content ion-padding">
        <IonLabel className="support-ticket-modal__field-label">
          {SUPPORT_STRINGS.modal.categoryLabel}
        </IonLabel>
        <IonList>
          <IonRadioGroup
            value={category}
            onIonChange={(event) =>
              setCategory(event.detail.value as SupportCategory)
            }
          >
            {SUPPORT_CATEGORIES.map((option) => (
              <IonItem key={option} lines="full">
                <IonLabel>{SUPPORT_CATEGORY_LABELS[option]}</IonLabel>
                <IonRadio slot="start" value={option} />
              </IonItem>
            ))}
          </IonRadioGroup>
        </IonList>

        <IonLabel className="support-ticket-modal__field-label">
          {SUPPORT_STRINGS.modal.messageLabel}
        </IonLabel>
        <IonTextarea
          value={message}
          onIonInput={(event) => setMessage(event.detail.value ?? '')}
          placeholder={SUPPORT_STRINGS.modal.messagePlaceholder}
          maxlength={SUPPORT_MESSAGE_MAX}
          rows={6}
          counter
        />

        <IonLabel className="support-ticket-modal__field-label">
          {SUPPORT_STRINGS.modal.nameLabel}
        </IonLabel>
        <IonInput
          value={providedName}
          onIonInput={(event) => {
            nameEdited.current = true;
            setProvidedName(event.detail.value ?? '');
          }}
          placeholder={SUPPORT_STRINGS.modal.namePlaceholder}
          maxlength={SUPPORT_PROVIDED_NAME_MAX}
        />

        <SupportAttachmentPicker attachments={attachments} />

        <IonNote className="support-ticket-modal__disclosure">
          {SUPPORT_STRINGS.modal.disclosure}
        </IonNote>
        <IonNote className="support-ticket-modal__facts">
          {SUPPORT_STRINGS.modal.disclosureFacts(
            clientFacts.appVersion,
            clientFacts.platform,
          )}
        </IonNote>
        <IonNote className="support-ticket-modal__reply">
          {SUPPORT_STRINGS.modal.replyExpectation}
        </IonNote>
      </div>
    </StandardModalLayout>
  );
};

export default SupportTicketModal;
