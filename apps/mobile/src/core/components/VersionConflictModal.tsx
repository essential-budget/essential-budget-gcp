import React from 'react';
import { IonContent, IonText, IonButton, IonIcon } from '@ionic/react';
import {
  alertCircleOutline,
  refreshOutline,
  checkmarkOutline,
} from 'ionicons/icons';
import type { ConflictModifiedBy } from '@my-eb-app/shared/schemas';
import StandardModalLayout from './StandardModalLayout';
import './VersionConflictModal.scss';

/**
 * Props for the VersionConflictModal component.
 *
 * @template T - The type of the entity data
 */
export interface VersionConflictModalProps<T = unknown> {
  /** Whether the modal is open */
  isOpen: boolean;
  /** Called when the modal is closed (any outcome) */
  onClose: () => void;
  /** The server's current version of the entity */
  serverData: T;
  /** Server's current version number */
  serverVersion: number;
  /**
   * Called when user chooses "Retry My Changes".
   * Receives the server version to use for the retry attempt.
   */
  onRetry: (serverVersion: number) => void;
  /**
   * Called when user chooses "Use Server Version".
   * The server data has already been applied; this just acknowledges and closes.
   */
  onUseServerVersion: () => void;
  /** Entity type for display (e.g., "item", "budget", "account") */
  entityType?: string;
  /** Entity name for display (optional) */
  entityName?: string;
  /**
   * Who made the newer change, when the server said (account conflicts, read
   * from the error with `parseConflictModifiedBy`). Absent reads as neutral.
   */
  modifiedBy?: ConflictModifiedBy;
  /** Whether a retry is in progress */
  isRetrying?: boolean;
  /**
   * Custom renderer for server data preview.
   * If not provided, a generic message is shown.
   */
  renderServerDataPreview?: (data: T) => React.ReactNode;
}

/**
 * Modal displayed when a version conflict occurs during an update.
 *
 * This happens when the record changed between when the current user loaded it
 * and when they tried to save: by the user themselves (this tab's own
 * balance-moving actions, another tab, or another device), by another member,
 * or by a system write. The copy is neutral unless `modifiedBy` says who; it never
 * guesses "another user" (bug batch R005c).
 *
 * The user can choose to:
 * 1. "Use Server Version" - Accept the server's current state and discard their changes
 * 2. "Retry My Changes" - Attempt to save again with the server's current version
 *
 * @example
 * ```tsx
 * <VersionConflictModal
 *   isOpen={showConflict}
 *   onClose={() => setShowConflict(false)}
 *   serverData={conflictData}
 *   serverVersion={conflictVersion}
 *   entityType="item"
 *   entityName={item.nm}
 *   onRetry={(version) => handleSaveWithVersion(version)}
 *   onUseServerVersion={() => setShowConflict(false)}
 * />
 * ```
 */
export function VersionConflictModal<T = unknown>({
  isOpen,
  onClose,
  serverData,
  serverVersion,
  onRetry,
  onUseServerVersion,
  entityType = 'record',
  entityName,
  modifiedBy,
  isRetrying = false,
  renderServerDataPreview,
}: VersionConflictModalProps<T>) {
  const handleRetry = () => {
    onRetry(serverVersion);
  };

  const handleUseServerVersion = () => {
    try {
      onUseServerVersion();
    } finally {
      onClose();
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Update Conflict"
      useReadableFonts
    >
      <IonContent>
        <div className="version-conflict-modal ion-padding">
          {/* Warning icon and message */}
          <div className="version-conflict-modal__header">
            <IonIcon
              icon={alertCircleOutline}
              className="version-conflict-modal__icon"
            />
            <IonText>
              <h2 className="version-conflict-modal__title">
                {entityName
                  ? `"${entityName}" has changed`
                  : `This ${entityType} has changed`}
              </h2>
            </IonText>
          </div>

          <IonText color="medium">
            <p
              className="version-conflict-modal__description"
              data-testid="version-conflict-attribution"
            >
              {describeChange(entityType, modifiedBy)}
            </p>
            <p className="version-conflict-modal__description">
              Your changes could not be saved because they would overwrite the
              other changes.
            </p>
          </IonText>

          {/* Server data preview (optional) */}
          {renderServerDataPreview && (
            <div className="version-conflict-modal__preview">
              <IonText color="medium">
                <p className="version-conflict-modal__preview-label">
                  Current server version:
                </p>
              </IonText>
              <div className="version-conflict-modal__preview-content">
                {renderServerDataPreview(serverData)}
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="version-conflict-modal__actions">
            <IonButton
              expand="block"
              fill="outline"
              onClick={handleUseServerVersion}
              disabled={isRetrying}
            >
              <IonIcon slot="start" icon={checkmarkOutline} />
              Use Server Version
            </IonButton>

            <IonButton
              expand="block"
              color="primary"
              onClick={handleRetry}
              disabled={isRetrying}
            >
              <IonIcon slot="start" icon={refreshOutline} />
              {isRetrying ? 'Retrying...' : 'Retry My Changes'}
            </IonButton>
          </div>

          <IonText color="medium">
            <p className="version-conflict-modal__hint">
              <strong>Use Server Version</strong> will discard your changes and
              keep the current server state.
              <br />
              <strong>Retry My Changes</strong> will attempt to save your
              changes again, which may overwrite the newer changes.
            </p>
          </IonText>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
}

/**
 * The sentence saying who changed the record. Only `modifiedBy` may name
 * anyone; without it the copy stays neutral.
 */
function describeChange(
  entityType: string,
  modifiedBy: ConflictModifiedBy | undefined,
): string {
  switch (modifiedBy?.kind) {
    case 'self':
      // Not "in another tab or device": this same tab's own balance-moving
      // actions (a transaction save, resolving an event, reversing one) also record the user as
      // the last writer, so the newer change may have come from right here.
      return `You changed this ${entityType} since you opened it.`;
    case 'member':
      return `${modifiedBy.label} changed this ${entityType} since you opened it.`;
    default:
      return `This ${entityType} changed since you opened it.`;
  }
}

export default VersionConflictModal;
