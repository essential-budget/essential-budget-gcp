/**
 * SVG Validation and Sanitization Utility
 *
 * Client-side SVG sanitization using a strict whitelist approach.
 * Prevents XSS attacks and ensures SVG content is safe for rendering.
 *
 * Usage:
 * - validateSvg(content) - Check if SVG is valid structure
 * - sanitizeSvg(content) - Clean and return safe SVG
 * - validateAndSanitizeSvg(content) - Combined validation and sanitization
 */

/**
 * Whitelist of allowed SVG elements
 * Only these elements will be preserved during sanitization
 */
const ALLOWED_ELEMENTS = new Set([
  // Root and structure
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',

  // Basic shapes
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',

  // Text
  'text',
  'tspan',

  // Clipping and masking
  'clippath',
  'mask',
  'pattern',

  // Gradients
  'lineargradient',
  'radialgradient',
  'stop',
]);

/**
 * Whitelist of allowed SVG attributes
 * Only these attributes will be preserved during sanitization
 */
const ALLOWED_ATTRIBUTES = new Set([
  // Core attributes
  'id',
  'class',
  'style',
  'xmlns',
  'xmlns:xlink',
  'version',

  // Viewbox and dimensions
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'preserveaspectratio',

  // Fill and stroke
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',

  // Path and shape attributes
  'd',
  'points',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x1',
  'y1',
  'x2',
  'y2',

  // Transform
  'transform',
  'transform-origin',

  // Clip and mask
  'clip-path',
  'clip-rule',
  'mask',

  // Gradient attributes
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'offset',
  'stop-color',
  'stop-opacity',

  // Pattern attributes
  'patternunits',
  'patterntransform',
  'patterncontentunits',

  // Text attributes
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'letter-spacing',
  'word-spacing',
  'text-decoration',
  'dx',
  'dy',
  'rotate',
  'textlength',
  'lengthadjust',

  // Reference attributes
  'href',
  'xlink:href',

  // Visibility and opacity
  'opacity',
  'visibility',
  'display',

  // Marker attributes (for arrows, etc.)
  'marker',
  'marker-start',
  'marker-mid',
  'marker-end',

  // Filter attributes (limited)
  'filter',

  // Misc
  'overflow',
  'pointer-events',
  'vector-effect',
]);

/**
 * Attributes that contain URLs and need special validation
 */
const URL_ATTRIBUTES = new Set([
  'href',
  'xlink:href',
  'fill',
  'stroke',
  'clip-path',
  'mask',
  'filter',
  'marker',
  'marker-start',
  'marker-mid',
  'marker-end',
]);

/**
 * Maximum SVG content size (50KB)
 */
const MAX_SVG_SIZE = 51200;

/**
 * SVG validation result
 */
export interface SvgValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * SVG sanitization result
 */
export interface SvgSanitizationResult {
  success: boolean;
  svg: string;
  errors: string[];
  removedElements: string[];
  removedAttributes: string[];
}

/**
 * Validate SVG content structure without sanitizing
 */
export function validateSvg(content: string): SvgValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Check for empty content
  if (!content || content.trim() === '') {
    errors.push('SVG content is empty');
    return { valid: false, errors, warnings };
  }

  // Check size limit
  if (content.length > MAX_SVG_SIZE) {
    errors.push(`SVG content exceeds maximum size of ${MAX_SVG_SIZE} bytes`);
    return { valid: false, errors, warnings };
  }

  // Check for basic SVG structure
  const trimmed = content.trim();
  if (!trimmed.startsWith('<svg')) {
    errors.push('Content does not start with <svg element');
    return { valid: false, errors, warnings };
  }

  if (!trimmed.endsWith('</svg>')) {
    errors.push('Content does not end with </svg>');
    return { valid: false, errors, warnings };
  }

  // Try to parse as XML
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'image/svg+xml');

    // Check for parsing errors
    const parserError = doc.querySelector('parsererror');
    if (parserError) {
      errors.push(`Invalid SVG XML: ${parserError.textContent}`);
      return { valid: false, errors, warnings };
    }

    // Check root element is SVG
    if (doc.documentElement.tagName.toLowerCase() !== 'svg') {
      errors.push('Root element must be <svg>');
      return { valid: false, errors, warnings };
    }

    // Check for dangerous content
    const dangerousCheck = checkForDangerousContent(doc);
    if (dangerousCheck.hasDangerous) {
      errors.push(...dangerousCheck.errors);
    }
    warnings.push(...dangerousCheck.warnings);
  } catch (e) {
    errors.push(`Failed to parse SVG: ${e instanceof Error ? e.message : 'Unknown error'}`);
    return { valid: false, errors, warnings };
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Check for dangerous content in parsed SVG
 */
function checkForDangerousContent(doc: Document): {
  hasDangerous: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Check for script elements
  const scripts = doc.querySelectorAll('script');
  if (scripts.length > 0) {
    errors.push('SVG contains <script> elements');
  }

  // Check for event handlers
  const allElements = doc.querySelectorAll('*');
  allElements.forEach((el) => {
    const attrs = Array.from(el.attributes);
    attrs.forEach((attr) => {
      if (attr.name.toLowerCase().startsWith('on')) {
        errors.push(`Element <${el.tagName.toLowerCase()}> contains event handler: ${attr.name}`);
      }
    });
  });

  // Check for javascript: URLs (security validation - not actual script URL usage)
  const elementsWithHref = doc.querySelectorAll('[href], [xlink\\:href]');
  elementsWithHref.forEach((el) => {
    const href = el.getAttribute('href') || el.getAttribute('xlink:href');
    // eslint-disable-next-line no-script-url
    if (href && href.toLowerCase().includes('javascript:')) {
      errors.push('SVG contains javascript: URL');
    }
  });

  // Check for external resources
  const externalElements = doc.querySelectorAll('[href^="http"], [xlink\\:href^="http"]');
  if (externalElements.length > 0) {
    warnings.push('SVG contains external URLs - these will be removed during sanitization');
  }

  // Check for foreignObject (can embed HTML)
  const foreignObjects = doc.querySelectorAll('foreignObject');
  if (foreignObjects.length > 0) {
    errors.push('SVG contains <foreignObject> elements');
  }

  return {
    hasDangerous: errors.length > 0,
    errors,
    warnings,
  };
}

/**
 * Sanitize SVG content by removing dangerous elements and attributes
 */
export function sanitizeSvg(content: string): SvgSanitizationResult {
  const errors: string[] = [];
  const removedElements: string[] = [];
  const removedAttributes: string[] = [];

  // Check size limit
  if (content.length > MAX_SVG_SIZE) {
    return {
      success: false,
      svg: '',
      errors: [`SVG content exceeds maximum size of ${MAX_SVG_SIZE} bytes`],
      removedElements: [],
      removedAttributes: [],
    };
  }

  // Parse SVG
  let doc: Document;
  try {
    const parser = new DOMParser();
    doc = parser.parseFromString(content, 'image/svg+xml');

    const parserError = doc.querySelector('parsererror');
    if (parserError) {
      return {
        success: false,
        svg: '',
        errors: [`Invalid SVG XML: ${parserError.textContent}`],
        removedElements: [],
        removedAttributes: [],
      };
    }
  } catch (e) {
    return {
      success: false,
      svg: '',
      errors: [`Failed to parse SVG: ${e instanceof Error ? e.message : 'Unknown error'}`],
      removedElements: [],
      removedAttributes: [],
    };
  }

  // Sanitize the document
  sanitizeElement(doc.documentElement, removedElements, removedAttributes);

  // Serialize back to string
  const serializer = new XMLSerializer();
  let sanitized = serializer.serializeToString(doc.documentElement);

  // Clean up any XML declarations or processing instructions
  sanitized = sanitized.replace(/<\?xml[^?]*\?>/gi, '').trim();

  return {
    success: true,
    svg: sanitized,
    errors,
    removedElements,
    removedAttributes,
  };
}

/**
 * Recursively sanitize an element and its children
 */
function sanitizeElement(
  element: Element,
  removedElements: string[],
  removedAttributes: string[],
): void {
  const tagName = element.tagName.toLowerCase();

  // Remove disallowed elements
  const childrenToRemove: Element[] = [];
  Array.from(element.children).forEach((child) => {
    const childTagName = child.tagName.toLowerCase();
    if (!ALLOWED_ELEMENTS.has(childTagName)) {
      childrenToRemove.push(child);
      removedElements.push(childTagName);
    } else {
      // Recursively sanitize allowed children
      sanitizeElement(child, removedElements, removedAttributes);
    }
  });

  // Remove children after iteration to avoid mutation issues
  childrenToRemove.forEach((child) => element.removeChild(child));

  // Sanitize attributes
  const attrsToRemove: string[] = [];
  Array.from(element.attributes).forEach((attr) => {
    const attrName = attr.name.toLowerCase();

    // Remove event handlers
    if (attrName.startsWith('on')) {
      attrsToRemove.push(attr.name);
      removedAttributes.push(`${tagName}:${attr.name}`);
      return;
    }

    // Remove disallowed attributes
    if (!ALLOWED_ATTRIBUTES.has(attrName)) {
      attrsToRemove.push(attr.name);
      removedAttributes.push(`${tagName}:${attr.name}`);
      return;
    }

    // Sanitize URL attributes
    if (URL_ATTRIBUTES.has(attrName)) {
      const value = attr.value.toLowerCase();

      // Remove javascript: URLs (security validation - not actual script URL usage)
      // eslint-disable-next-line no-script-url
      if (value.includes('javascript:')) {
        attrsToRemove.push(attr.name);
        removedAttributes.push(`${tagName}:${attr.name} (javascript URL)`);
        return;
      }

      // Remove external URLs (keep internal references and data URIs)
      if (
        attrName === 'href' ||
        attrName === 'xlink:href'
      ) {
        if (
          value.startsWith('http://') ||
          value.startsWith('https://') ||
          value.startsWith('//')
        ) {
          attrsToRemove.push(attr.name);
          removedAttributes.push(`${tagName}:${attr.name} (external URL)`);
        }
      }
    }

    // Sanitize style attribute
    if (attrName === 'style') {
      const sanitizedStyle = sanitizeStyleAttribute(attr.value);
      if (sanitizedStyle !== attr.value) {
        element.setAttribute(attr.name, sanitizedStyle);
      }
    }
  });

  // Remove attributes after iteration
  attrsToRemove.forEach((attrName) => element.removeAttribute(attrName));
}

/**
 * Sanitize CSS style attribute value
 */
function sanitizeStyleAttribute(style: string): string {
  // Remove any url() values that could be external
  let sanitized = style.replace(/url\s*\([^)]*\)/gi, '');

  // Remove expression() (IE)
  sanitized = sanitized.replace(/expression\s*\([^)]*\)/gi, '');

  // Remove -moz-binding (Firefox)
  sanitized = sanitized.replace(/-moz-binding\s*:[^;]*/gi, '');

  // Remove behavior (IE)
  sanitized = sanitized.replace(/behavior\s*:[^;]*/gi, '');

  // Remove javascript: in any value
  sanitized = sanitized.replace(/javascript\s*:/gi, '');

  return sanitized.trim();
}

/**
 * Validate and sanitize SVG content in one operation
 */
export function validateAndSanitizeSvg(content: string): {
  valid: boolean;
  svg: string;
  errors: string[];
  warnings: string[];
} {
  // First validate
  const validation = validateSvg(content);

  // If there are hard errors that can't be fixed, return early
  if (!validation.valid) {
    // Check if the errors are ones that can be fixed by sanitization
    const unfixableErrors = validation.errors.filter(
      (e) =>
        e.includes('empty') ||
        e.includes('maximum size') ||
        e.includes('not start with') ||
        e.includes('not end with') ||
        e.includes('Invalid SVG XML'),
    );

    if (unfixableErrors.length > 0) {
      return {
        valid: false,
        svg: '',
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }
  }

  // Sanitize
  const sanitization = sanitizeSvg(content);

  if (!sanitization.success) {
    return {
      valid: false,
      svg: '',
      errors: sanitization.errors,
      warnings: [],
    };
  }

  // Collect warnings about removed content
  const warnings = [...validation.warnings];
  if (sanitization.removedElements.length > 0) {
    warnings.push(
      `Removed ${sanitization.removedElements.length} disallowed elements: ${[...new Set(sanitization.removedElements)].join(', ')}`,
    );
  }
  if (sanitization.removedAttributes.length > 0) {
    warnings.push(
      `Removed ${sanitization.removedAttributes.length} disallowed attributes`,
    );
  }

  return {
    valid: true,
    svg: sanitization.svg,
    errors: [],
    warnings,
  };
}

/**
 * Quick check if string looks like valid SVG (without full parsing)
 */
export function isLikelySvg(content: string): boolean {
  if (!content) return false;
  const trimmed = content.trim();
  return trimmed.startsWith('<svg') && trimmed.endsWith('</svg>');
}

/**
 * Get SVG dimensions from content
 */
export function getSvgDimensions(content: string): {
  width: number | null;
  height: number | null;
  viewBox: string | null;
} {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'image/svg+xml');
    const svg = doc.documentElement;

    const width = svg.getAttribute('width');
    const height = svg.getAttribute('height');
    const viewBox = svg.getAttribute('viewBox');

    return {
      width: width ? parseFloat(width) : null,
      height: height ? parseFloat(height) : null,
      viewBox,
    };
  } catch {
    return { width: null, height: null, viewBox: null };
  }
}

/**
 * Normalize SVG for consistent rendering
 * - Ensures viewBox is set
 * - Removes width/height attributes (allows CSS sizing)
 * - Adds default stroke/fill for currentColor support
 */
export function normalizeSvg(content: string): string {
  const result = sanitizeSvg(content);
  if (!result.success) return content;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(result.svg, 'image/svg+xml');
    const svg = doc.documentElement;

    // Ensure viewBox exists
    if (!svg.hasAttribute('viewBox')) {
      const width = svg.getAttribute('width') || '24';
      const height = svg.getAttribute('height') || '24';
      svg.setAttribute('viewBox', `0 0 ${parseFloat(width)} ${parseFloat(height)}`);
    }

    // Remove explicit width/height for CSS control
    svg.removeAttribute('width');
    svg.removeAttribute('height');

    const serializer = new XMLSerializer();
    return serializer.serializeToString(svg);
  } catch {
    return result.svg;
  }
}
