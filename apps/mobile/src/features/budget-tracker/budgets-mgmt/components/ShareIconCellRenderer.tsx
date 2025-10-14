import React, { useState, useRef } from 'react';
import { IonIcon, IonBadge, IonPopover, IonContent, IonList, IonItem, IonSpinner } from '@ionic/react';
import { peopleOutline, lockClosedOutline, chevronDown, globeOutline } from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetShareResponse } from '@my-eb-app/shared/schemas';
import { useApp } from '@/core/features/app/contexts/AppContext';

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
  const [sharingData, setSharingData] = useState<BudgetShareResponse[] | null>(null);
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

    if (!sharingData && !loading) {
      setLoading(true);
      setError(null);
      try {
        // For public budgets, this will return owner information
        // For shared budgets, this will return share information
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

  // For limited view, find the current user's share info
  const currentUserShare = isLimitedView && sharingData && sharingData.length > 0
    ? sharingData[0] // When limited, backend only returns the current user's share
    : null;

  // Group shares by permission level (for full view)
  const groupedShares = !isLimitedView && sharingData
    ? {
        owners: sharingData.filter(s => s.permission === 'owner'),
        editors: sharingData.filter(s => s.permission === 'edit'),
        viewers: sharingData.filter(s => s.permission === 'view'),
      }
    : null;

  // For full view non-owners, find their own share to show "Shared By" info
  const myShareInfo = !isLimitedView && permission !== 'owner' && sharingData
    ? sharingData.find(s => (s as any).is_current_user)
    : null;

  // Format date
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          height: '100%',
          gap: '8px',
          paddingLeft: '8px',
          paddingRight: '8px',
          width: '100%',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
          <div
            style={{
              position: 'relative',
              right: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IonIcon
              icon={displayIcon}
              style={{ fontSize: '20px', opacity: 0.7 }}
            />
            {shareCount > 0 && (
              <IonBadge
                style={{
                  position: 'absolute',
                  top: '-10px',
                  right: '-8px',
                  fontSize: '10px',
                  minWidth: '16px',
                  height: '16px',
                  padding: '0 4px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'none',
                }}
              >
                {shareCount}
              </IonBadge>
            )}
          </div>
          <span
            style={{
              fontSize: '14px',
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
              padding: '4px',
            }}
          >
            <IonIcon
              icon={chevronDown}
              style={{
                fontSize: '16px',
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
        style={{
          '--min-width': '280px',
          '--max-width': '360px',
          '--max-height': '400px',
          '--offset-y': '8px',
        }}
      >
        <IonContent>
          <IonList>
            {/* Public budget message and owner info */}
            {isPublic && (
              <>
                <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '8px', '--padding-bottom': '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <IonIcon icon={globeOutline} style={{ fontSize: '20px' }} />
                    <strong>Public Budget</strong>
                  </div>
                </IonItem>
                <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '2px', '--padding-bottom': '4px', fontSize: '14px', opacity: 0.8 }}>
                  This budget is publicly accessible to anyone with the link.
                  {permission === 'owner' && ' Click the budget to manage sharing settings.'}
                </IonItem>

                {/* Show owner information */}
                {!loading && !error && sharingData && sharingData.length > 0 && (
                  <>
                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '8px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Budget Owner:</strong>
                    </IonItem>
                    <IonItem lines="none" style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '8px', '--min-height': '28px', fontSize: '14px' }}>
                      <div>
                        {sharingData[0].user_email || sharingData[0].shared_with_email}
                        {sharingData[0].user_name && (
                          <div style={{ fontSize: '12px', opacity: 0.7 }}>
                            {sharingData[0].user_name}
                          </div>
                        )}
                      </div>
                    </IonItem>
                  </>
                )}
              </>
            )}

            {/* Loading state (for non-public budgets) */}
            {!isPublic && loading && (
              <IonItem lines="none">
                <div style={{ display: 'flex', justifyContent: 'center', width: '100%', padding: '8px' }}>
                  <IonSpinner />
                </div>
              </IonItem>
            )}

            {/* Error state (for non-public budgets) */}
            {!isPublic && error && (
              <IonItem lines="none">
                <div style={{ padding: '8px 12px', color: 'var(--ion-color-danger)' }}>
                  {error}
                </div>
              </IonItem>
            )}

            {/* Limited view (non-public, non-owner without full visibility) */}
            {!isPublic && !loading && !error && isLimitedView && currentUserShare && (
              <>
                {/* Limited view: Show only shared by and shared on */}
                <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '4px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                  <strong>Shared by:</strong>
                </IonItem>
                <IonItem lines="none" style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '2px', '--min-height': '28px', fontSize: '14px' }}>
                  {(currentUserShare as any).shared_by_email || 'Unknown'}
                  {(currentUserShare as any).shared_by_name && (
                    <div style={{ fontSize: '12px', opacity: 0.7 }}>
                      {(currentUserShare as any).shared_by_name}
                    </div>
                  )}
                </IonItem>

                <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '6px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                  <strong>Shared On:</strong>
                </IonItem>
                <IonItem lines="none" style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '4px', '--min-height': '28px', fontSize: '14px' }}>
                  {formatDate(currentUserShare.created_at)}
                </IonItem>
              </>
            )}

            {/* Full view (non-public budgets with shares) */}
            {!isPublic && !loading && !error && !isLimitedView && groupedShares && (
              <>
                {/* Full view: Show all users grouped by permission */}

                {/* For non-owners, show who shared with them first */}
                {myShareInfo && (
                  <>
                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '4px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Shared by:</strong>
                    </IonItem>
                    <IonItem lines="none" style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '2px', '--min-height': '28px', fontSize: '14px' }}>
                      {(myShareInfo as any).shared_by_email || 'Unknown'}
                      {(myShareInfo as any).shared_by_name && (
                        <div style={{ fontSize: '12px', opacity: 0.7 }}>
                          {(myShareInfo as any).shared_by_name}
                        </div>
                      )}
                    </IonItem>

                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '6px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Shared On:</strong>
                    </IonItem>
                    <IonItem lines="none" style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '6px', '--min-height': '28px', fontSize: '14px' }}>
                      {formatDate(myShareInfo.created_at)}
                    </IonItem>
                  </>
                )}

                {/* Owners Section */}
                {groupedShares.owners.length > 0 && (
                  <>
                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': myShareInfo ? '8px' : '4px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Owners:</strong>
                    </IonItem>
                    {groupedShares.owners.map((share) => (
                      <IonItem
                        key={share.id}
                        lines="none"
                        style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '2px', '--min-height': '28px', fontSize: '14px' }}
                      >
                        <div style={{ width: '100%' }}>
                          <div>{share.user_email || share.shared_with_email}</div>
                          {share.user_name && (
                            <div style={{ fontSize: '12px', opacity: 0.7 }}>
                              {share.user_name}
                            </div>
                          )}
                        </div>
                      </IonItem>
                    ))}
                  </>
                )}

                {/* Editors Section */}
                {groupedShares.editors.length > 0 && (
                  <>
                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '6px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Editors:</strong>
                    </IonItem>
                    {groupedShares.editors.map((share) => (
                      <IonItem
                        key={share.id}
                        lines="none"
                        style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '2px', '--min-height': '28px', fontSize: '14px' }}
                      >
                        <div style={{ width: '100%' }}>
                          <div>{share.user_email || share.shared_with_email}</div>
                          {share.user_name && (
                            <div style={{ fontSize: '12px', opacity: 0.7 }}>
                              {share.user_name}
                            </div>
                          )}
                        </div>
                      </IonItem>
                    ))}
                  </>
                )}

                {/* Viewers Section */}
                {groupedShares.viewers.length > 0 && (
                  <>
                    <IonItem lines="none" style={{ '--padding-start': '12px', '--padding-top': '6px', '--padding-bottom': '2px', '--min-height': '32px' }}>
                      <strong>Viewers:</strong>
                    </IonItem>
                    {groupedShares.viewers.map((share) => (
                      <IonItem
                        key={share.id}
                        lines="none"
                        style={{ '--padding-start': '24px', '--padding-top': '2px', '--padding-bottom': '2px', '--min-height': '28px', fontSize: '14px' }}
                      >
                        <div style={{ width: '100%' }}>
                          <div>{share.user_email || share.shared_with_email}</div>
                          {share.user_name && (
                            <div style={{ fontSize: '12px', opacity: 0.7 }}>
                              {share.user_name}
                            </div>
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
                    <div style={{ padding: '8px 12px', opacity: 0.7 }}>
                      No sharing details available
                    </div>
                  </IonItem>
                )}
              </>
            )}
          </IonList>
        </IonContent>
      </IonPopover>
    </>
  );
};

export default ShareIconCellRenderer;
