/* eslint-disable @typescript-eslint/no-explicit-any */
// Button Cell Renderer Component
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonButton, IonButtons, IonIcon } from '@ionic/react';

export interface ButtonCellRendererProps extends ICellRendererParams {
  buttonText?: string;
  icon?: string;
  ariaLabel?: string;
  onClick?: (data: any) => void;
}

const ButtonCellRenderer: React.FC<ButtonCellRendererProps> = (props) => {
  const { data, buttonText, icon, ariaLabel, onClick } = props;

  // If no data or it's a header row, don't render the button
  if (!data || data.header) return null;

  // Use the value as button text if buttonText is not provided and no icon
  const text = buttonText || props.value || 'Action';

  const handleClick = (e: React.MouseEvent) => {
    // Prevent the click from triggering row selection
    e.stopPropagation();

    // Call the provided onClick handler with the row data
    if (onClick) {
      onClick(data);
    }
  };

  // Return an IonButton with an icon if icon is provided, otherwise a regular button
  if (icon) {
    return (
      <IonButtons slot="start">
        <IonButton onClick={handleClick} aria-label={ariaLabel || text}>
          <IonIcon slot="icon-only" icon={icon} />
        </IonButton>
      </IonButtons>
    );
  }

  return (
    <button className="ag-grid-button" onClick={handleClick} type="button">
      {text}
    </button>
  );
};

export default ButtonCellRenderer;
