import React from 'react';
import { IonItem, IonLabel } from '@ionic/react';

export interface ZoomControlsProps {
  zoomLevel: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  isDefaultZoom: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  /** Custom style for the IonItem container */
  style?: React.CSSProperties;
}

/**
 * Reusable zoom controls component for chart settings modals.
 * Displays current zoom level and +/−/Reset buttons.
 */
export const ZoomControls: React.FC<ZoomControlsProps> = ({
  zoomLevel,
  canZoomIn,
  canZoomOut,
  isDefaultZoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  style,
}) => {
  const buttonStyle = (enabled: boolean): React.CSSProperties => ({
    padding: '4px 12px',
    fontSize: '1rem',
    borderRadius: '4px',
    border: '1px solid var(--ion-color-medium)',
    background: 'var(--ion-background-color)',
    color: enabled ? 'var(--ion-text-color)' : 'var(--ion-color-medium)',
    cursor: enabled ? 'pointer' : 'not-allowed',
  });

  const resetButtonStyle: React.CSSProperties = {
    padding: '4px 8px',
    fontSize: '0.85rem',
    borderRadius: '4px',
    border: '1px solid var(--ion-color-medium)',
    background: 'var(--ion-background-color)',
    color: 'var(--ion-text-color)',
    cursor: 'pointer',
  };

  return (
    <IonItem style={style}>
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
          style={buttonStyle(canZoomOut)}
        >
          −
        </button>
        <button
          onClick={onZoomIn}
          disabled={!canZoomIn}
          style={buttonStyle(canZoomIn)}
        >
          +
        </button>
        {!isDefaultZoom && (
          <button onClick={onResetZoom} style={resetButtonStyle}>
            Reset
          </button>
        )}
      </div>
    </IonItem>
  );
};

export default ZoomControls;
