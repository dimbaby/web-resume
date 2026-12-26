declare module "pagedjs" {
  export type PagedStylesheet = string | Record<string, string>;

  export class Previewer {
    chunker: { removePages(): void };
    polisher: { styleEl?: HTMLStyleElement; destroy(): void };
    preview(
      content: string | HTMLElement,
      stylesheets?: PagedStylesheet[],
      renderTo?: HTMLElement,
    ): Promise<{ total: number }>;
  }
}
