import React, { useState } from 'react';
import {
  IonIcon,
  IonPopover,
  IonContent,
  IonList,
  IonItem,
  IonSpinner,
} from '@ionic/react';
import {
  peopleOutline,
  lockClosedOutline,
  chevronDown,
  globeOutline,
} from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetShareResponse } from '@my-eb-app/shared/schemas';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { ScalableBadge } from '@/core/components/ScalableBadge';
import './ShareIconCellRenderer.scss';

interface ShareIconCellRendererProps {
  data: Budget;
  node?: {
    isSelected: () => boolean;
  };
}

const ShareIconCellRenderer: React.FC<ShareIconCellRendererProps> = ({
  data,
  node,
}) => {
  const shareCount = data.shrCnt || 0;
  const permission = data.perm;
  const isPublic = (data as any).isPub || false;
  const { budgetTrackerService } = useApp();

  const [popoverState, setPopoverState] = useState<{
    open: boolean;
    event: Event | null;
  }>({ open: false, event: null });
  const [sharingData, setSharingData] = useState<BudgetShareResponse[] | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Show icon if budget has a permission level set
  if (!permission) return null;

  // Check if row is selected
  const isSelected = node?.isSelected();

  // Private budget (owner who hasn't shared and budget is not public)
  const isPrivate = permission === 'owner' && shareCount === 0 && !isPublic;

  // Map permission to display label
  const permissionLabels = {
    owner: 'Owner',
    edit: 'Editor',
    view: 'Viewer',
  };

  // Determine display label and icon
  let displayLabel: string;
  let displayIcon: string;

  if (isPublic) {
    displayLabel = 'Public';
    displayIcon = globeOutline;
  } else if (isPrivate) {
    displayLabel = 'Private';
    displayIcon = lockClosedOutline;
  } else {
    displayLabel = permissionLabels[permission];
    displayIcon = peopleOutline;
  }

  const handleChevronClick = async (e: React.MouseEvent) => {
    e.stopPropagation();

    // If already open, just toggle closed
    if (popoverState.open) {
      setPopoverState({ open: false, event: null });
      return;
    }

    // Open popover and fetch data if not already loaded
    setPopoverState({ open: true, event: e.nativeEvent });

    // Only fetch if user is owner OR visibility is enabled
    const canViewShares = permission === 'owner' || (data as any).shrVis;

    if (!sharingData && !loading && canViewShares) {
      setLoading(true);
      setError(null);
      try {
        const shares = await budgetTrackerService.getBudgetShares(data.id);
        setSharingData(shares);
      } catch (err) {
        console.error('Error fetching budget shares:', err);
        setError('Failed to load sharing details');
      } finally {
        setLoading(false);
      }
    }
  };

  // Determine if we're showing limited view (non-owner without full access)
  const isLimitedView = permission !== 'owner' && !(data as any).shrVis;

  // Group shares by permission level (for full view)
  const groupedShares =
    !isLimitedView && sharingData
      ? {
          owners: sharingData.filter((s) => s.permission === 'owner'),
          editors: sharingData.filter((s) => s.permission === 'edit'),
          viewers: sharingData.filter((s) => s.permission === 'view'),
        }
      : null;

  // For non-owners, find their own share to show "Shared By" info
  const myShareInfo =
    !isLimitedView && permission !== 'owner' && sharingData
      ? sharingData.find((s) => (s as any).is_current_user)
      : null;

  // For public budget users who are not in the share list, get owner info
  const publicBudgetOwner =
    isPublic && permission !== 'owner' && !myShareInfo && groupedShares?.owners[0];

  // Format date
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  // Get shared by text for header
  const getSharedByText = () => {
    if (myShareInfo) {
      // User is in share list - can show email
      const name = (myShareInfo as any).shared_by_name || (myShareInfo as any).shared_by_email || 'Unknown';
      return `Shared by ${name} on ${formatDate(myShareInfo.created_at)}`;
    }
    if (publicBudgetOwner) {
      // Public budget user not in share list - show username only for privacy
      const name = publicBudgetOwner.user_name || 'the owner';
      return `Created by ${name}`;
    }
    return null;
  };

  const sharedByText = getSharedByText();

  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          height: '100%',
          gap: '0.5rem',
          paddingLeft: '0.5rem',
          paddingRight: '0.5rem',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flex: 1,
          }}
        >
          <div
            style={{
              position: 'relative',
              right: '0.25rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IonIcon
              icon={displayIcon}
              style={{ fontSize: '1.25rem', opacity: 0.7 }}
            />
            {shareCount > 0 && (
              <ScalableBadge
                style={{
                  position: 'absolute',
                  top: '-0.625rem',
                  right: '-0.5rem',
                  borderRadius: '50%',
                  pointerEvents: 'none',
                }}
              >
                {shareCount}
              </ScalableBadge>
            )}
          </div>
          <span
            style={{
              fontSize: '0.875rem',
              color: 'inherit',
              opacity: isSelected ? 1 : 0.8,
            }}
          >
            {displayLabel}
          </span>
        </div>
        {/* Show chevron if budget is shared or public (not for private budgets) */}
        {!isPrivate && (
          <div
            onClick={handleChevronClick}
            style={{
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              padding: '0.25rem',
            }}
          >
            <IonIcon
              icon={chevronDown}
              style={{
                fontSize: '1rem',
                opacity: 0.7,
              }}
            />
          </div>
        )}
      </div>

      <IonPopover
        isOpen={popoverState.open}
        event={popoverState.event || undefined}
        onDidDismiss={() => setPopoverState({ open: false, event: null })}
        dismissOnSelect={false}
        showBackdrop={true}
        side="bottom"
        alignment="end"
        className="share-details-popover"
      >
        <div className="share-details-container">
          {/* Fixed header section */}
          {isPublic && (
            <div className={`share-details-header${isLimitedView && !loading && !error ? ' no-border' : ''}`}>
              <div className="share-details-title">
                <IonIcon icon={globeOutline} style={{ fontSize: '1.25rem' }} />
                <strong>Public Budget</strong>
              </div>
              <div className="share-details-subtitle">
                This budget is publicly accessible to anyone with the link
                (read-only).
                {permission === 'owner' &&
                  ' Direct shares below retain their individual permissions.'}
              </div>
              {sharedByText && permission !== 'owner' && (
                <div className="share-details-shared-by">{sharedByText}</div>
              )}
            </div>
          )}

          {/* Scrollable content section */}
          <IonContent>
            <IonList>
              {/* Loading state */}
              {loading && (
                <IonItem lines="none">
                  <div className="share-details-loading">
                    <IonSpinner />
                  </div>
                </IonItem>
              )}

              {/* Error state */}
              {error && (
                <IonItem lines="none">
                  <div className="share-details-error">{error}</div>
                </IonItem>
              )}

              {/* Limited view message (non-owner without full visibility enabled) */}
              {!isPublic && !loading && !error && isLimitedView && (
                <IonItem lines="none">
                  <div className="share-details-limited">
                    The budget owner has not enabled sharing details visibility.
                  </div>
                </IonItem>
              )}

              {/* Full view (owner or full visibility enabled - includes public budgets) */}
              {!loading && !error && !isLimitedView && groupedShares && (
                <>
                  {/* Owners Section */}
                  {groupedShares.owners.length > 0 && (
                    <>
                      <IonItem lines="none">
                        <strong>Owners:</strong>
                      </IonItem>
                      {groupedShares.owners.map((share) => (
                        <IonItem key={share.id} lines="none">
                          <div className="share-user-entry">
                            <div>{share.user_name || share.user_email || share.shared_with_email}</div>
                            {share.user_name && share.user_email && (
                              <div className="share-user-email">{share.user_email}</div>
                            )}
                          </div>
                        </IonItem>
                      ))}
                    </>
                  )}

                  {/* Editors Section */}
                  {groupedShares.editors.length > 0 && (
                    <>
                      <IonItem lines="none">
                        <strong>Editors:</strong>
                      </IonItem>
                      {groupedShares.editors.map((share) => (
                        <IonItem key={share.id} lines="none">
                          <div className="share-user-entry">
                            <div>{share.user_name || share.user_email || share.shared_with_email}</div>
                            {share.user_name && share.user_email && (
                              <div className="share-user-email">{share.user_email}</div>
                            )}
                          </div>
                        </IonItem>
                      ))}
                    </>
                  )}

                  {/* Viewers Section */}
                  {groupedShares.viewers.length > 0 && (
                    <>
                      <IonItem lines="none">
                        <strong>Viewers:</strong>
                      </IonItem>
                      {groupedShares.viewers.map((share) => (
                        <IonItem key={share.id} lines="none">
                          <div className="share-user-entry">
                            <div>{share.user_name || share.user_email || share.shared_with_email}</div>
                            {share.user_name && share.user_email && (
                              <div className="share-user-email">{share.user_email}</div>
                            )}
                          </div>
                        </IonItem>
                      ))}
                    </>
                  )}

                  {/* No shares found */}
                  {groupedShares.owners.length === 0 &&
                    groupedShares.editors.length === 0 &&
                    groupedShares.viewers.length === 0 && (
                      <IonItem lines="none">
                        <div className="share-details-empty">
                          No sharing details available
                        </div>
                      </IonItem>
                    )}
                </>
              )}
            </IonList>
          </IonContent>
        </div>
      </IonPopover>
    </>
  );
};

export default ShareIconCellRenderer;
