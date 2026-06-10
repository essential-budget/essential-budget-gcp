/**
 * Type declarations for potrace package
 */
declare module 'potrace' {
  /**
   * Turn policy determines how to resolve ambiguities during decomposition
   * of bitmaps into paths.
   */
  type TurnPolicy =
    | 'black' // Prefer to connect black (foreground) components
    | 'white' // Prefer to connect white (background) components
    | 'left' // Always take a left turn
    | 'right' // Always take a right turn
    | 'minority' // Prefer to connect minority component (default)
    | 'majority'; // Prefer to connect majority component

  interface PotraceParameters {
    /** Brightness threshold 0-255 (default: 128) */
    threshold?: number;
    /** Suppress speckles up to this size in pixels (default: 2) */
    turdSize?: number;
    /** Enable curve optimization to reduce Bezier segments (default: true) */
    optCurve?: boolean;
    /** Curve optimization tolerance - higher = smoother curves (default: 0.2) */
    optTolerance?: number;
    /**
     * Corner threshold parameter (default: 1.0)
     * Range: 0.0 (polygon with sharp corners) to 1.333 (no corners, all curves)
     * Higher values produce smoother curves with fewer corners
     */
    alphaMax?: number;
    /** How to resolve ambiguities in path decomposition (default: 'minority') */
    turnPolicy?: TurnPolicy;
    /** Fill color for paths (default: 'black') */
    color?: string;
    /** Background color (default: 'transparent') */
    background?: string;
  }

  class Potrace {
    setParameters(params: PotraceParameters): void;
    loadImage(
      input: Buffer | string,
      callback: (err: Error | null) => void,
    ): void;
    getSVG(): string;
    getPathTag(): string;
    getSymbol(id: string): string;
  }

  interface PotraceStatic {
    trace(
      input: Buffer | string,
      callback: (err: Error | null, svg: string, instance: Potrace) => void,
    ): void;
    trace(
      input: Buffer | string,
      params: PotraceParameters,
      callback: (err: Error | null, svg: string, instance: Potrace) => void,
    ): void;
    posterize(
      input: Buffer | string,
      callback: (err: Error | null, svg: string) => void,
    ): void;
    posterize(
      input: Buffer | string,
      params: PotraceParameters & { steps?: number | number[] },
      callback: (err: Error | null, svg: string) => void,
    ): void;
    Potrace: typeof Potrace;
  }

  const potrace: PotraceStatic;
  export = potrace;
}
