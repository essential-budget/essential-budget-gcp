import React from 'react';
import { IonContent, IonText, IonButton, IonIcon } from '@ionic/react';
import {
  alertCircleOutline,
  refreshOutline,
  checkmarkOutline,
} from 'ionicons/icons';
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
 * This happens when another user (or browser tab) modified the same record
 * between when the current user loaded it and when they tried to save.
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
                Someone else edited this {entityType}
              </h2>
            </IonText>
          </div>

          <IonText color="medium">
            <p className="version-conflict-modal__description">
              {entityName ? (
                <>
                  The {entityType} "{entityName}" was modified by another user
                  (or in another tab) since you opened it.
                </>
              ) : (
                <>
                  This {entityType} was modified by another user (or in another
                  tab) since you opened it.
                </>
              )}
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
              changes again, which may overwrite the other user's changes.
            </p>
          </IonText>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
}

export default VersionConflictModal;
