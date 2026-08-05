/**
 * UsageWarningModal - Shows when attempting to delete a theme/icon set that's in use
 *
 * Displays:
 * - List of accessible budgets using the resource (clickable)
 * - Count of inaccessible budgets
 * - Option to download backup before deletion
 * - Confirmation to force delete
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonContent,
  IonSpinner,
} from '@ionic/react';
import {
  warningOutline,
  downloadOutline,
  lockClosedOutline,
} from 'ionicons/icons';
import { Icon } from './Icon';
import StandardModalLayout from './StandardModalLayout';

export interface UsageData {
  totalBudgets: number;
  accessibleBudgets: Array<{ id: string; name: string }>;
  inaccessibleCount: number;
}

interface UsageWarningModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  resourceType: 'theme' | 'icon set';
  resourceName: string;
  usage: UsageData;
  onBackup?: () => Promise<void>;
  onForceDelete: () => Promise<void>;
  onNavigateToBudget?: (budgetId: string) => void;
}

export const UsageWarningModal: React.FC<UsageWarningModalProps> = ({
  isOpen,
  onDismiss,
  resourceType,
  resourceName,
  usage,
  onBackup,
  onForceDelete,
  onNavigateToBudget,
}) => {
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  const handleBackup = async () => {
    if (!onBackup) return;
    setIsBackingUp(true);
    try {
      await onBackup();
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleForceDelete = async () => {
    setIsDeleting(true);
    try {
      await onForceDelete();
      onDismiss();
    } finally {
      setIsDeleting(false);
    }
  };

  const handleClose = () => {
    setShowConfirmDelete(false);
    onDismiss();
  };

  // Title-case EVERY word, not just the first character: 'icon set' is two
  // words, and capitalizing only its first letter rendered "Icon set In Use"
  // in the dialog title (D-015).
  const capitalizedType = resourceType.replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleClose}
      title={`${capitalizedType} In Use`}
      hideSave
      useReadableFonts
    >
      <IonContent>
        <div style={{ padding: '16px' }}>
          {/* Warning Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '16px',
              padding: '16px',
              backgroundColor: 'var(--ion-color-warning-tint)',
              borderRadius: '8px',
            }}
          >
            <Icon
              ionIcon={warningOutline}
              style={{
                fontSize: '32px',
                color: 'var(--ion-color-warning-shade)',
              }}
            />
            <div>
              <h3
                style={{ margin: 0, color: 'var(--ion-color-warning-shade)' }}
              >
                Cannot Delete
              </h3>
              <p
                style={{ margin: '4px 0 0 0', color: 'var(--ion-text-color)' }}
              >
                <strong>{resourceName}</strong> is used by {usage.totalBudgets}{' '}
                budget
                {usage.totalBudgets !== 1 ? 's' : ''}.
              </p>
            </div>
          </div>

          {/* Accessible Budgets */}
          {usage.accessibleBudgets.length > 0 && (
            <>
              <h4 style={{ marginBottom: '8px' }}>
                Budgets using this {resourceType}:
              </h4>
              <IonList>
                {usage.accessibleBudgets.map((budget) => (
                  <IonItem
                    key={budget.id}
                    button={!!onNavigateToBudget}
                    onClick={() => {
                      if (onNavigateToBudget) {
                        onNavigateToBudget(budget.id);
                        onDismiss();
                      }
                    }}
                  >
                    <IonLabel>{budget.name}</IonLabel>
                  </IonItem>
                ))}
              </IonList>
            </>
          )}

          {/* Inaccessible Budgets */}
          {usage.inaccessibleCount > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '16px',
                padding: '12px',
                backgroundColor: 'var(--ion-color-light)',
                borderRadius: '8px',
              }}
            >
              <Icon
                ionIcon={lockClosedOutline}
                color="var(--ion-color-medium)"
              />
              <IonNote>
                Plus {usage.inaccessibleCount} budget
                {usage.inaccessibleCount !== 1 ? 's' : ''} you don&apos;t have
                access to
              </IonNote>
            </div>
          )}

          {/* Options */}
          <div style={{ marginTop: '24px' }}>
            <h4 style={{ marginBottom: '12px' }}>Options:</h4>

            <IonNote style={{ display: 'block', marginBottom: '16px' }}>
              You can switch these budgets to a different {resourceType}, or
              force delete and let them fall back to the default.
            </IonNote>

            {/* Backup Button */}
            {onBackup && (
              <IonButton
                expand="block"
                fill="outline"
                onClick={handleBackup}
                disabled={isBackingUp || isDeleting}
                style={{ marginBottom: '12px' }}
              >
                {isBackingUp ? (
                  <IonSpinner name="crescent" style={{ marginRight: '8px' }} />
                ) : (
                  <Icon ionIcon={downloadOutline} slot="start" />
                )}
                Download Backup First
              </IonButton>
            )}

            {/* Delete Anyway Section */}
            {!showConfirmDelete ? (
              <IonButton
                expand="block"
                fill="outline"
                color="danger"
                onClick={() => setShowConfirmDelete(true)}
                disabled={isBackingUp || isDeleting}
              >
                <Icon icon="Trash" slot="start" />
                Delete Anyway...
              </IonButton>
            ) : (
              <div
                style={{
                  padding: '16px',
                  backgroundColor: 'var(--ion-color-danger-tint)',
                  borderRadius: '8px',
                }}
              >
                <p
                  style={{
                    margin: '0 0 12px 0',
                    color: 'var(--ion-color-danger-shade)',
                  }}
                >
                  <strong>Are you sure?</strong> Budgets using this{' '}
                  {resourceType} will fall back to the default. This cannot be
                  undone.
                </p>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem',
                  }}
                >
                  <IonButton
                    expand="block"
                    color="danger"
                    onClick={handleForceDelete}
                    disabled={isDeleting}
                  >
                    {isDeleting ? (
                      <IonSpinner
                        name="crescent"
                        style={{ marginRight: '8px' }}
                      />
                    ) : (
                      <Icon icon="Trash" slot="start" />
                    )}
                    Yes, Delete
                  </IonButton>
                  <IonButton
                    expand="block"
                    fill="outline"
                    onClick={() => setShowConfirmDelete(false)}
                    disabled={isDeleting}
                  >
                    Cancel
                  </IonButton>
                </div>
              </div>
            )}
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default UsageWarningModal;
