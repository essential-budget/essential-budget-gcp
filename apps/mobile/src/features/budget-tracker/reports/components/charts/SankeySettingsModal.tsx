import React from 'react';
import { IonLabel, IonItem, IonList, IonListHeader, IonRange } from '@ionic/react';
import { refreshOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { Account } from '@my-eb-app/shared/types/budget-tracker';

/** Display levels configuration for Sankey chart */
export interface SankeyDisplayLevels {
  incomeCategories: boolean;
  incomeSubcategories: boolean;
  incomeItems: boolean;
  accounts: boolean;
  expenseCategories: boolean;
  expenseSubcategories: boolean;
  expenseItems: boolean;
  // Index signature for Record<string, boolean> compatibility with StorageUtils
  [key: string]: boolean;
}

/** Default values for Sankey chart settings */
export const SANKEY_DEFAULTS = {
  NODE_PADDING_EM: 1.21875,
  NODE_WIDTH_EM: 1.8125,
  COLUMN_SPACING_EM_DESKTOP: 13.75, // 30%
  COLUMN_SPACING_EM_MOBILE: 10, // 15%
  DISPLAY_LEVELS: {
    incomeCategories: false,
    incomeSubcategories: false,
    incomeItems: true,
    accounts: true,
    expenseCategories: true,
    expenseSubcategories: true,
    expenseItems: true,
  } as SankeyDisplayLevels,
};

interface SankeySettingsModalProps {
  /** Whether the modal is open */
  isOpen: boolean;
  /** Callback when the modal is closed */
  onClose: () => void;
  /** Whether running on mobile device */
  isMobile: boolean;
  /** Available accounts */
  accounts: Account[];

  // General settings
  showInnerLabels: boolean;
  onShowInnerLabelsChange: (value: boolean) => void;
  showAmountsInDiagram: boolean;
  onShowAmountsInDiagramChange: (value: boolean) => void;
  showPercentagesInDiagram: boolean;
  onShowPercentagesInDiagramChange: (value: boolean) => void;
  percentDecimals: number;
  onPercentDecimalsChange: (value: number) => void;

  // Zoom controls
  zoomLevel: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  isDefaultZoom: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;

  // Layout settings
  nodePaddingEm: number;
  onNodePaddingEmChange: (value: number) => void;
  nodeWidthEm: number;
  onNodeWidthEmChange: (value: number) => void;
  columnSpacingEm: number;
  onColumnSpacingEmChange: (value: number) => void;

  // Display levels
  displayLevels: SankeyDisplayLevels;
  onDisplayLevelsChange: (levels: SankeyDisplayLevels) => void;

  // Account visibility
  hiddenAccounts: string[];
  onHiddenAccountsChange: (accounts: string[]) => void;

  // Individual events settings
  showIndividualIncomeEvents: boolean;
  onShowIndividualIncomeEventsChange: (value: boolean) => void;
  includeIncomeEventName: boolean;
  onIncludeIncomeEventNameChange: (value: boolean) => void;
  showIndividualExpenseEvents: boolean;
  onShowIndividualExpenseEventsChange: (value: boolean) => void;
  includeExpenseEventName: boolean;
  onIncludeExpenseEventNameChange: (value: boolean) => void;
}

/**
 * Settings modal for the Sankey (Flow Diagram) chart.
 *
 * Extracted from D3CashFlowSankeyChart to reduce file size.
 */
export const SankeySettingsModal: React.FC<SankeySettingsModalProps> = ({
  isOpen,
  onClose,
  isMobile,
  accounts,

  showInnerLabels,
  onShowInnerLabelsChange,
  showAmountsInDiagram,
  onShowAmountsInDiagramChange,
  showPercentagesInDiagram,
  onShowPercentagesInDiagramChange,
  percentDecimals,
  onPercentDecimalsChange,

  zoomLevel,
  canZoomIn,
  canZoomOut,
  isDefaultZoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,

  nodePaddingEm,
  onNodePaddingEmChange,
  nodeWidthEm,
  onNodeWidthEmChange,
  columnSpacingEm,
  onColumnSpacingEmChange,

  displayLevels,
  onDisplayLevelsChange,

  hiddenAccounts,
  onHiddenAccountsChange,

  showIndividualIncomeEvents,
  onShowIndividualIncomeEventsChange,
  includeIncomeEventName,
  onIncludeIncomeEventNameChange,
  showIndividualExpenseEvents,
  onShowIndividualExpenseEventsChange,
  includeExpenseEventName,
  onIncludeExpenseEventNameChange,
}) => {
  const incomeLevels = [
    'incomeCategories',
    'incomeSubcategories',
    'incomeItems',
  ] as const;
  const expenseLevels = [
    'expenseCategories',
    'expenseSubcategories',
    'expenseItems',
  ] as const;

  const formatLevelName = (level: string) => {
    const nameMap: Record<string, string> = {
      incomeCategories: 'Show categories',
      incomeSubcategories: 'Show subcategories',
      incomeItems: 'Show items',
      expenseCategories: 'Show categories',
      expenseSubcategories: 'Show subcategories',
      expenseItems: 'Show items',
    };
    return nameMap[level] || level;
  };

  const nestedItemStyle = { paddingLeft: '24px' };

  const handleResetToDefaults = () => {
    onNodePaddingEmChange(SANKEY_DEFAULTS.NODE_PADDING_EM);
    onNodeWidthEmChange(SANKEY_DEFAULTS.NODE_WIDTH_EM);
    onColumnSpacingEmChange(
      isMobile
        ? SANKEY_DEFAULTS.COLUMN_SPACING_EM_MOBILE
        : SANKEY_DEFAULTS.COLUMN_SPACING_EM_DESKTOP,
    );
    onShowAmountsInDiagramChange(false);
    onShowPercentagesInDiagramChange(true);
    onPercentDecimalsChange(1);
    onShowIndividualIncomeEventsChange(true);
    onIncludeIncomeEventNameChange(false);
    onShowIndividualExpenseEventsChange(true);
    onIncludeExpenseEventNameChange(false);
    onDisplayLevelsChange(SANKEY_DEFAULTS.DISPLAY_LEVELS);
    onHiddenAccountsChange([]);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Chart Settings - Flow Diagram"
      hideSave
      className="cash-flow-settings-modal"
    >
      <IonList>
        <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500 }}>
          General
        </IonListHeader>
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() => onShowInnerLabelsChange(!showInnerLabels)}
        >
          <IonLabel style={{ fontSize: '1rem' }}>Show inner labels</IonLabel>
          <EBToggle slot="end" checked={showInnerLabels} />
        </IonItem>
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() => onShowAmountsInDiagramChange(!showAmountsInDiagram)}
        >
          <IonLabel style={{ fontSize: '1rem' }}>Show amounts</IonLabel>
          <EBToggle slot="end" checked={showAmountsInDiagram} />
        </IonItem>
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() =>
            onShowPercentagesInDiagramChange(!showPercentagesInDiagram)
          }
        >
          <IonLabel style={{ fontSize: '1rem' }}>Show percentages</IonLabel>
          <EBToggle slot="end" checked={showPercentagesInDiagram} />
        </IonItem>
        {showPercentagesInDiagram && (
          <IonItem style={{ paddingLeft: '40px' }}>
            <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
              Decimal places: {percentDecimals}
            </IonLabel>
            <IonRange
              min={0}
              max={4}
              step={1}
              value={percentDecimals}
              snaps
              ticks
              onIonChange={(e) => onPercentDecimalsChange(e.detail.value as number)}
            />
          </IonItem>
        )}
        <IonItem style={nestedItemStyle}>
          <IonLabel style={{ fontSize: '1rem' }}>
            Zoom: {Math.round(zoomLevel * 100)}%
          </IonLabel>
          <div
            slot="end"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <button
              onClick={onZoomOut}
              disabled={!canZoomOut}
              style={{
                padding: '4px 12px',
                fontSize: '1rem',
                borderRadius: '4px',
                border: '1px solid var(--ion-color-medium)',
                background: 'var(--ion-background-color)',
                color: canZoomOut
                  ? 'var(--ion-text-color)'
                  : 'var(--ion-color-medium)',
                cursor: canZoomOut ? 'pointer' : 'not-allowed',
              }}
            >
              −
            </button>
            <button
              onClick={onZoomIn}
              disabled={!canZoomIn}
              style={{
                padding: '4px 12px',
                fontSize: '1rem',
                borderRadius: '4px',
                border: '1px solid var(--ion-color-medium)',
                background: 'var(--ion-background-color)',
                color: canZoomIn
                  ? 'var(--ion-text-color)'
                  : 'var(--ion-color-medium)',
                cursor: canZoomIn ? 'pointer' : 'not-allowed',
              }}
            >
              +
            </button>
            {!isDefaultZoom && (
              <button
                onClick={onResetZoom}
                style={{
                  padding: '4px 8px',
                  fontSize: '0.85rem',
                  borderRadius: '4px',
                  border: '1px solid var(--ion-color-medium)',
                  background: 'var(--ion-background-color)',
                  color: 'var(--ion-text-color)',
                  cursor: 'pointer',
                }}
              >
                Reset
              </button>
            )}
          </div>
        </IonItem>
        <IonItem style={nestedItemStyle}>
          {(() => {
            // Node Spacing: 0% = 0.9375em (min, prevents text overlap), 100% = 3.75em (max)
            const minEm = 0.9375;
            const maxEm = 3.75;
            const percent = Math.round(
              ((nodePaddingEm - minEm) / (maxEm - minEm)) * 100,
            );
            return (
              <>
                <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                  Node Spacing: {percent}%
                </IonLabel>
                <IonRange
                  min={0}
                  max={100}
                  step={5}
                  value={percent}
                  onIonChange={(e) => {
                    const newPercent = e.detail.value as number;
                    onNodePaddingEmChange(
                      minEm + (newPercent / 100) * (maxEm - minEm),
                    );
                  }}
                />
              </>
            );
          })()}
        </IonItem>
        <IonItem style={nestedItemStyle}>
          {(() => {
            // Node Width: 0% = 0.625em (min), 100% = 12.5em (max)
            const minEm = 0.625;
            const maxEm = 12.5;
            const percent = Math.round(
              ((nodeWidthEm - minEm) / (maxEm - minEm)) * 100,
            );
            return (
              <>
                <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                  Node Width: {percent}%
                </IonLabel>
                <IonRange
                  min={0}
                  max={100}
                  step={5}
                  value={percent}
                  onIonChange={(e) => {
                    const newPercent = e.detail.value as number;
                    const newNodeWidthEm =
                      minEm + (newPercent / 100) * (maxEm - minEm);
                    onNodeWidthEmChange(newNodeWidthEm);
                    // Ensure column spacing stays above minimum (nodeWidth + 3em, min 6.25em)
                    const minColumnSpacingEm = Math.max(6.25, newNodeWidthEm + 3);
                    if (columnSpacingEm < minColumnSpacingEm) {
                      onColumnSpacingEmChange(minColumnSpacingEm);
                    }
                  }}
                />
              </>
            );
          })()}
        </IonItem>
        <IonItem style={nestedItemStyle}>
          {(() => {
            // Column Spacing: 0% = minRequired, 100% = 31.25em (max)
            const maxEm = 31.25;
            const minRequiredEm = Math.max(6.25, nodeWidthEm + 3);
            const effectiveEm = Math.max(columnSpacingEm, minRequiredEm);
            const range = maxEm - minRequiredEm;
            const percent =
              range > 0
                ? Math.round(((effectiveEm - minRequiredEm) / range) * 100)
                : 0;
            return (
              <>
                <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                  Column Spacing: {percent}%
                </IonLabel>
                <IonRange
                  min={0}
                  max={100}
                  step={5}
                  value={percent}
                  onIonChange={(e) => {
                    const newPercent = e.detail.value as number;
                    onColumnSpacingEmChange(
                      minRequiredEm + (newPercent / 100) * range,
                    );
                  }}
                />
              </>
            );
          })()}
        </IonItem>

        <IonListHeader
          style={{
            fontSize: '1.125rem',
            fontWeight: 500,
            marginTop: '8px',
          }}
        >
          Accounts
        </IonListHeader>
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() =>
            onDisplayLevelsChange({
              ...displayLevels,
              accounts: !displayLevels.accounts,
            })
          }
        >
          <IonLabel style={{ fontSize: '1rem' }}>Show account level</IonLabel>
          <EBToggle slot="end" checked={displayLevels.accounts} />
        </IonItem>
        {accounts.length > 1 && (
          <>
            <IonItem style={nestedItemStyle} lines="none">
              <IonLabel
                style={{
                  fontSize: '0.8125rem',
                  fontWeight: 500,
                  color: 'var(--ion-color-medium)',
                }}
              >
                Data Filters
              </IonLabel>
            </IonItem>
            {accounts
              .filter((account) => account.id)
              .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
              .map((account) => {
                const accountId = account.id!;
                const isVisible = !hiddenAccounts.includes(accountId);
                return (
                  <IonItem
                    key={accountId}
                    button
                    style={{ paddingLeft: '40px' }}
                    onClick={() => {
                      if (isVisible) {
                        onHiddenAccountsChange([...hiddenAccounts, accountId]);
                      } else {
                        onHiddenAccountsChange(
                          hiddenAccounts.filter((id) => id !== accountId),
                        );
                      }
                    }}
                  >
                    <IonLabel style={{ fontSize: '1rem' }}>{account.nm}</IonLabel>
                    <EBToggle slot="end" checked={isVisible} />
                  </IonItem>
                );
              })}
          </>
        )}

        <IonListHeader
          style={{
            fontSize: '1.125rem',
            fontWeight: 500,
            marginTop: '8px',
          }}
        >
          Income
        </IonListHeader>
        {incomeLevels.map((level) => (
          <IonItem
            key={level}
            button
            style={nestedItemStyle}
            onClick={() =>
              onDisplayLevelsChange({
                ...displayLevels,
                [level]: !displayLevels[level],
              })
            }
          >
            <IonLabel style={{ fontSize: '1rem' }}>
              {formatLevelName(level)}
            </IonLabel>
            <EBToggle slot="end" checked={displayLevels[level]} />
          </IonItem>
        ))}
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() =>
            onShowIndividualIncomeEventsChange(!showIndividualIncomeEvents)
          }
        >
          <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
            Show individual events
            <p
              style={{
                fontSize: '0.75rem',
                color: 'var(--ion-color-medium)',
                marginTop: '4px',
              }}
            >
              Disabled for quarterly and yearly chart views.
            </p>
          </IonLabel>
          <EBToggle slot="end" checked={showIndividualIncomeEvents} />
        </IonItem>
        {showIndividualIncomeEvents && (
          <IonItem
            button
            style={{ paddingLeft: '40px' }}
            onClick={() => onIncludeIncomeEventNameChange(!includeIncomeEventName)}
          >
            <IonLabel style={{ fontSize: '1rem' }}>Include event name</IonLabel>
            <EBToggle slot="end" checked={includeIncomeEventName} />
          </IonItem>
        )}

        <IonListHeader
          style={{
            fontSize: '1.125rem',
            fontWeight: 500,
            marginTop: '8px',
          }}
        >
          Expenses
        </IonListHeader>
        {expenseLevels.map((level) => (
          <IonItem
            key={level}
            button
            style={nestedItemStyle}
            onClick={() =>
              onDisplayLevelsChange({
                ...displayLevels,
                [level]: !displayLevels[level],
              })
            }
          >
            <IonLabel style={{ fontSize: '1rem' }}>
              {formatLevelName(level)}
            </IonLabel>
            <EBToggle slot="end" checked={displayLevels[level]} />
          </IonItem>
        ))}
        <IonItem
          button
          style={nestedItemStyle}
          onClick={() =>
            onShowIndividualExpenseEventsChange(!showIndividualExpenseEvents)
          }
        >
          <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
            Show individual events
            <p
              style={{
                fontSize: '0.75rem',
                color: 'var(--ion-color-medium)',
                marginTop: '4px',
              }}
            >
              Disabled for quarterly and yearly chart views.
            </p>
          </IonLabel>
          <EBToggle slot="end" checked={showIndividualExpenseEvents} />
        </IonItem>
        {showIndividualExpenseEvents && (
          <IonItem
            button
            style={{ paddingLeft: '40px' }}
            onClick={() =>
              onIncludeExpenseEventNameChange(!includeExpenseEventName)
            }
          >
            <IonLabel style={{ fontSize: '1rem' }}>Include event name</IonLabel>
            <EBToggle slot="end" checked={includeExpenseEventName} />
          </IonItem>
        )}

        <IonItem lines="none" />

        <IonItem
          button
          onClick={handleResetToDefaults}
          detail={false}
          lines="none"
          className="ion-text-center"
        >
          <IonLabel color="primary">
            <Icon
              ionIcon={refreshOutline}
              style={{ verticalAlign: 'middle', marginRight: '8px' }}
            />
            Reset to Defaults
          </IonLabel>
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};

export default SankeySettingsModal;
