import { FC, HTMLAttributes } from 'react';
import { sanitizeSvg } from '@/core/utils/sanitizeSvg';

interface SafeSvgProps extends HTMLAttributes<HTMLDivElement> {
  /** Untrusted SVG markup. Sanitized before it is inserted into the DOM. */
  svg: string;
  /**
   * Inject `width/height="100%"` so the SVG fills its container. Applied to the
   * already-sanitized markup (a trusted literal edit), never to attacker bytes.
   */
  fitContainer?: boolean;
}

/**
 * Renders untrusted SVG inside a div after sanitizing it (H5/L12).
 *
 * Use this for every community / AI-generated / user-authored SVG instead of a
 * raw `dangerouslySetInnerHTML`, so no sink can be missed. All div props
 * (className, style, etc.) pass through.
 */
export const SafeSvg: FC<SafeSvgProps> = ({
  svg,
  fitContainer,
  ...divProps
}) => {
  let clean = sanitizeSvg(svg);
  if (fitContainer && clean && !clean.includes('width="100%"')) {
    clean = clean.replace('<svg', '<svg width="100%" height="100%"');
  }
  return <div {...divProps} dangerouslySetInnerHTML={{ __html: clean }} />;
};
