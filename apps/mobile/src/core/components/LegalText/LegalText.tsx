/**
 * LegalText - Inline wrapper for legal text requiring readable system fonts
 *
 * Use this for:
 * - Disclaimers (AI, affiliate, financial advice)
 * - Consent text
 * - Terms and conditions links
 * - Privacy notices
 *
 * Renders a <span> that only changes font-family and color.
 * Does not affect layout.
 */

import React from 'react';
import './LegalText.scss';

interface LegalTextProps {
  children: React.ReactNode;
  className?: string;
}

export const LegalText: React.FC<LegalTextProps> = ({
  children,
  className = '',
}) => <span className={`legal-text ${className}`}>{children}</span>;

export default LegalText;
