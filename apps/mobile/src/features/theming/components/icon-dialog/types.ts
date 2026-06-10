/**
 * Shared types for Icon Edit Dialog components
 */

import type { IconRowData } from '../../utils/icon-row-utils';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  GenerationProgress,
  GenerationError,
} from '../../hooks/useIconGeneration';

/** Data passed when saving an icon */
export interface IconSaveData {
  key: string;
  nm: string;
  desc: string;
  /**
   * Token for a freshly generated icon. When present, the server persists the
   * SVG it generated for this token. Absent for metadata-only edits (the SVG is
   * left unchanged). The client never sends raw SVG.
   */
  generationId?: string;
  category?: string;
  tags?: string[];
  cornerSmoothing?: number;
}

/** Props for the main IconEditDialog */
export interface IconEditDialogProps {
  isOpen: boolean;
  iconSetId: string | null;
  iconStyle?: string;
  /** Icon set's default corner smoothing (0-100%) */
  iconSetCornerSmoothing?: number;
  /** Icon to edit, or null for creating a new icon */
  icon: IconRowData | null;
  /** If true, dialog is read-only (e.g., revoked icon set) */
  readOnly?: boolean;
  /** Whether to show the default icon preview (only when icon set has useDef enabled) */
  showDefaultPreview?: boolean;
  onClose: () => void;
  onSave: (icon: IconSaveData) => Promise<void>;
  /** Called when quality preference changes, so parent can update batch operations */
  onQualityChange?: (quality: ImagenQuality) => void;
}

/** Props for IconPreviewSection */
export interface IconPreviewSectionProps {
  /** Original icon being edited (null for new icons) */
  originalIcon: IconRowData | null;
  /** Currently generated SVG */
  generatedSvg: string | null;
  /** Whether generation is in progress */
  isGenerating: boolean;
  /** Current generation progress */
  generationProgress: GenerationProgress;
  /** Last generation error */
  lastError: GenerationError | null;
  /** Description to generate from */
  description: string;
  /** Whether to show the default icon preview (only when icon set has useDef enabled) */
  showDefaultPreview?: boolean;
  /** Callback to generate icon */
  onGenerate: () => void;
  /** Callback to clear error */
  onClearError: () => void;
}

/** Props for IconMetadataSection */
export interface IconMetadataSectionProps {
  /** Whether in read-only mode */
  readOnly: boolean;
  /** Current category */
  category: string;
  /** Callback when category changes */
  onCategoryChange: (category: string) => void;
  /** Current tags */
  tags: string[];
  /** Callback when tags change */
  onTagsChange: (tags: string[]) => void;
  /** AI-expanded description */
  expandedDescription: string | null;
  /** Show note about regeneration overwriting changes */
  showRegenerateNote?: boolean;
}
