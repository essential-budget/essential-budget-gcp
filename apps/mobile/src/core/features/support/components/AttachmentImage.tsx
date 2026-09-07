import React, { useEffect, useState } from 'react';
import { IonNote } from '@ionic/react';
import { supportApiService } from '../services/SupportApiService';
import { SUPPORT_STRINGS } from '../supportStrings';
import './AttachmentImage.scss';

/**
 * One screenshot in a thread (support modal A2, R10 / S7; representation
 * decision 5).
 *
 * The bytes live behind `GET /tickets/:id/attachments/:aid`, which needs the
 * bearer token, so `<img src="/api/support/...">` would 401: the blob is
 * fetched through the service (which uses `fetchWithAuth`), turned into an
 * object URL, and revoked when this component unmounts or the attachment
 * changes. A failed fetch renders the placeholder line ONCE - there is no
 * retry loop, because a thread with three broken images would otherwise hammer
 * the API for as long as the page is open.
 */
interface AttachmentImageProps {
  ticketId: string;
  attachmentId: string;
}

const AttachmentImage: React.FC<AttachmentImageProps> = ({
  ticketId,
  attachmentId,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let created: string | null = null;
    let cancelled = false;
    setObjectUrl(null);
    setFailed(false);

    void supportApiService.fetchAttachmentBlob(ticketId, attachmentId).then(
      (blob) => {
        if (cancelled) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [ticketId, attachmentId]);

  if (failed) {
    return (
      <IonNote className="support-attachment-image__failed" color="medium">
        {SUPPORT_STRINGS.thread.attachmentUnavailable}
      </IonNote>
    );
  }

  if (!objectUrl) {
    return (
      <div
        className="support-attachment-image__pending"
        data-testid="attachment-pending"
      />
    );
  }

  return (
    <img
      className="support-attachment-image"
      data-testid="attachment-image"
      src={objectUrl}
      alt={SUPPORT_STRINGS.thread.attachmentAlt}
    />
  );
};

export default AttachmentImage;
