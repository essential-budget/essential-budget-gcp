import React, { useState } from 'react';
import {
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
import { Icon } from '@/core/components/Icon';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetShareResponse, ACCESS_TYPE } from '@my-eb-app/shared/schemas';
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
  // Access type: 1=Private, 2=Shared, 3=Public
  const isPublic = data.acc === ACCESS_TYPE.PUBLIC;
  const isShared = data.acc === ACCESS_TYPE.SHARED;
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

  // Check if row is selected
  const isSelected = node?.isSelected();

  // Treat undefined permission as 'owner' (newly created budgets may not have perm set yet)
  const effectivePermission = permission || 'owner';

  // Private budget: not shared and not public (respect explicit acc field)
  const isPrivate = !isShared && !isPublic;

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
    displayLabel = permissionLabels[effectivePermission];
    displayIcon = peopleOutline;
  }

  const handleChevronClick = async (e: React.MouseEvent) => {
    e.stopPropagation();

    // If already open, just toggle closed
    if (popoverState.open) {
      setPopoverState({ open: false, event: null });
      return;
    }

    // A fetch from a previous click is still in flight
    if (loading) {
      return;
    }

    // Only fetch if user is owner OR visibility is enabled
    const canViewShares =
      effectivePermission === 'owner' || (data as any).shrVis;

    // Fetch BEFORE presenting: Ionic measures the popover once, at present
    // time. Presenting with only the small spinner and letting the loaded
    // list replace it left the popover sized to the spinner, so for rows
    // near the bottom of the viewport the grown content ran off-screen.
    // With the final content in place at present time, Ionic's overflow
    // adjustment flips the popover above the trigger when needed.
    if (!sharingData && canViewShares) {
      const event = e.nativeEvent;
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
      setPopoverState({ open: true, event });
      return;
    }

    setPopoverState({ open: true, event: e.nativeEvent });
  };

  // Determine if we're showing limited view (non-owner without full access)
  const isLimitedView =
    effectivePermission !== 'owner' && !(data as any).shrVis;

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
    !isLimitedView && effectivePermission !== 'owner' && sharingData
      ? sharingData.find((s) => (s as any).is_current_user)
      : null;

  // For public budget users who are not in the share list, get owner info
  const publicBudgetOwner =
    isPublic &&
    effectivePermission !== 'owner' &&
    !myShareInfo &&
    groupedShares?.owners[0];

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
      // User is in share list - show username if available, otherwise email
      const name =
        (myShareInfo as any).shared_by_username ||
        (myShareInfo as any).shared_by_email ||
        'Unknown';
      return `Shared by ${name} on ${formatDate(myShareInfo.created_at)}`;
    }
    if (publicBudgetOwner) {
      // Public budget user not in share list - show email only for privacy
      const name = publicBudgetOwner.shared_with_email || 'the owner';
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
            <Icon
              ionIcon={displayIcon}
              size="1.25rem"
              style={{ opacity: 0.7 }}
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
            {loading ? (
              <IonSpinner
                name="crescent"
                style={{ width: '1rem', height: '1rem' }}
              />
            ) : (
              <Icon
                ionIcon={chevronDown}
                size="1rem"
                style={{
                  opacity: 0.7,
                }}
              />
            )}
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
            <div
              className={`share-details-header${isLimitedView && !error ? ' no-border' : ''}`}
            >
              <div className="share-details-title">
                <Icon ionIcon={globeOutline} size="1.25rem" />
                <strong>Public Budget</strong>
              </div>
              <div className="share-details-subtitle">
                This budget is publicly accessible to anyone with the link
                (read-only).
              </div>
              {sharedByText && effectivePermission !== 'owner' && (
                <div className="share-details-shared-by">{sharedByText}</div>
              )}
            </div>
          )}

          {/* Scrollable content section */}
          <IonContent>
            <IonList>
              {/* Error state */}
              {error && (
                <IonItem lines="none">
                  <div className="share-details-error">{error}</div>
                </IonItem>
              )}

              {/* Limited view message (non-owner without full visibility enabled) */}
              {!isPublic && !error && isLimitedView && (
                <IonItem lines="none">
                  <div className="share-details-limited">
                    The budget owner has not enabled sharing details visibility.
                  </div>
                </IonItem>
              )}

              {/* Full view (owner or full visibility enabled - includes public budgets) */}
              {!error && !isLimitedView && groupedShares && (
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
                            <div>{share.shared_with_email}</div>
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
                            <div>{share.shared_with_email}</div>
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
                            <div>{share.shared_with_email}</div>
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
