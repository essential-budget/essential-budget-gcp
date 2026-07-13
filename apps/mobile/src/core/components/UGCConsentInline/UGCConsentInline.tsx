/**
 * UGCConsentInline - Inline Community Content Disclaimer
 *
 * Google Play UGC compliance requirement. Shows in place of content
 * until user accepts. Used for community tabs (themes, icons, etc).
 */

import React from 'react';
import { UGCConsentContent } from '../UGCConsentContent';
import './UGCConsentInline.scss';

interface UGCConsentInlineProps {
  onAccept?: () => void;
}

export const UGCConsentInline: React.FC<UGCConsentInlineProps> = ({
  onAccept,
}) => {
  return (
    <div className="ugc-consent-inline">
      <UGCConsentContent onAccept={onAccept} />
    </div>
  );
};

export default UGCConsentInline;
