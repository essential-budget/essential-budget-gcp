// Button Cell Renderer Component
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonButton, IonIcon, IonSpinner } from '@ionic/react';

export interface ButtonCellRendererProps extends ICellRendererParams {
  buttonText?: string;
  /** Ionicons icon name */
  icon?: string;
  /** Function to dynamically determine icon based on row data */
  iconFunction?: (data: unknown) => string;
  /** Custom SVG source path (e.g., '/ai-wand.svg') */
  iconSrc?: string;
  ariaLabel?: string;
  onClick?: (data: unknown) => void;
  isLoading?: (data: unknown) => boolean;
  isDisabled?: (data: unknown) => boolean;
  isRowSelected?: (data: unknown) => boolean;
  selectedRowKey?: string;
}

const ButtonCellRenderer: React.FC<ButtonCellRendererProps> = (props) => {
  const { data, node, buttonText, icon, iconFunction, iconSrc, ariaLabel, onClick, isLoading, isDisabled, isRowSelected, selectedRowKey } = props;

  // Determine the icon to use - dynamic function takes precedence
  const resolvedIcon = iconFunction ? iconFunction(data) : icon;

  // Check if row is selected for color adjustment
  // Priority: selectedRowKey (direct comparison) > isRowSelected callback > ag-grid's selection
  const dataKey = data?.key || data?.id;
  const isSelected = selectedRowKey
    ? selectedRowKey === dataKey
    : isRowSelected
      ? isRowSelected(data)
      : (node?.isSelected() ?? false);

  // If no data or it's a header row, don't render the button
  if (!data || data.header) return null;

  // Use the value as button text if buttonText is not provided and no icon
  const text = buttonText || props.value || 'Action';

  // Check if this cell is in loading state
  const loading = isLoading ? isLoading(data) : false;

  // Check if this cell is disabled
  const disabled = isDisabled ? isDisabled(data) : false;

  const handleClick = (e: React.MouseEvent) => {
    // Prevent the click from triggering row selection
    e.stopPropagation();

    // Don't trigger click while loading or disabled
    if (loading || disabled) return;

    // Call the provided onClick handler with the row data
    if (onClick) {
      onClick(data);
    }
  };

  // Centered container style
  const containerStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  };

  // Return spinner if loading
  // Use dark color when row is selected (yellow background needs contrast)
  if (loading) {
    return (
      <div style={containerStyle}>
        <IonSpinner
          name="crescent"
          color={isSelected ? 'dark' : undefined}
          style={{
            width: '20px',
            height: '20px',
          }}
        />
      </div>
    );
  }

  // Return an IonButton with an icon if icon or iconSrc is provided, otherwise a regular button
  if (resolvedIcon || iconSrc) {
    return (
      <div style={containerStyle}>
        <IonButton
          className="grid-cell-button"
          onClick={handleClick}
          aria-label={ariaLabel || text}
          fill="clear"
          color="primary"
          size="default"
          disabled={disabled}
        >
          <IonIcon
            slot="icon-only"
            icon={resolvedIcon}
            src={iconSrc}
            style={{ fontSize: '1.4rem' }}
          />
        </IonButton>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <button className="ag-grid-button" onClick={handleClick} type="button">
        {text}
      </button>
    </div>
  );
};

export default ButtonCellRenderer;
