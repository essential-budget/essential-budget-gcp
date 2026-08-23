import React from 'react';
import { IonText } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import InfoPopover from './InfoPopover';

interface FieldLabelProps {
  label: string;
  required?: boolean;
  info?: string | React.ReactNode;
  infoTriggerId?: string;
  stacked?: boolean;
  icon?: string; // Ionicon name to display after the label
}

const FieldLabel: React.FC<FieldLabelProps> = ({
  label,
  required = false,
  info,
  infoTriggerId,
  stacked = false,
  icon,
}) => {
  const baseStyles: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontFamily:
      'var(--eb-theme-font-heading, var(--ion-font-family, system-ui, sans-serif))',
    fontSize: 'calc(var(--eb-theme-font-heading-size, 1) * 0.9rem)',
    fontWeight: 'var(--eb-theme-font-heading-weight, 600)' as unknown as number,
    // A field label is static text, not a control. On the accent token it read
    // as a link on every form in the app - seven of them on the receipt detail
    // alone - so nothing on the screen looked like plain text. Theme-independent:
    // the accent is blue here and magenta under a magenta theme, but in every
    // theme it is the "this is interactive" colour.
    //
    // The fallback chain is required, not decorative. `--eb-theme-text-muted` is
    // emitted by theme-css.utils.ts (and run through ensureContrastOnSurfaces,
    // so it clears AA) ONLY when a custom theme is applied; under the default
    // theme it is undefined, and an unresolved var() voids the whole declaration
    // and inherits the parent's colour (D-056). `--ion-color-medium` is the
    // right fallback: it is one of the three foregrounds the contrast pass
    // already guarantees, and it is what ProfileEditModal.scss:87 and ~190 other
    // sites already use for muted text.
    color: 'var(--eb-theme-text-muted, var(--ion-color-medium))',
  };

  const horizontalStyles = {
    whiteSpace: 'nowrap' as const,
    flexShrink: 0,
    minWidth: 'calc(130px * var(--user-font-scale-factor, 1))',
    marginRight: '12px',
    marginBottom: '4px',
    paddingTop: '8px',
  };

  const stackedStyles = {
    width: '100%',
    paddingTop: '4px',
  };

  return (
    <div
      style={{
        ...baseStyles,
        ...(stacked ? stackedStyles : horizontalStyles),
      }}
    >
      <span
        style={
          stacked
            ? { display: 'flex', alignItems: 'center', gap: '6px' }
            : {
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                // paddingLeft: '0.25em',
              }
        }
      >
        <span>
          {label}
          {required && (
            <>
              {' '}
              <IonText color="danger">*</IonText>
            </>
          )}
        </span>
        {icon && (
          <Icon ionIcon={icon} size="1rem" color="var(--ion-color-medium)" />
        )}
      </span>
      {info && (
        <InfoPopover content={info} triggerId={infoTriggerId} iconSize={25} />
      )}
    </div>
  );
};

export default FieldLabel;
