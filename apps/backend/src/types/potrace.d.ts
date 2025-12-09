/**
 * Type declarations for potrace package
 */
declare module 'potrace' {
  interface PotraceParameters {
    threshold?: number;
    turdSize?: number;
    optCurve?: boolean;
    optTolerance?: number;
    color?: string;
    background?: string;
  }

  class Potrace {
    setParameters(params: PotraceParameters): void;
    loadImage(input: Buffer | string, callback: (err: Error | null) => void): void;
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
