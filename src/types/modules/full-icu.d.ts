declare module 'full-icu' {
  export function install(): void;
  export function install(options: { localePath?: string }): void;
  export function getDataPath(): string;
}
