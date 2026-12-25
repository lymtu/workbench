// Wails injects the runtime at this path in the desktop WebView.
declare module "*/wails/runtime.js" {
  export const Events: {
    On(name: string, callback: (event: { data: unknown }) => void): () => void;
  };
  export interface CancellablePromise<T> extends Promise<T> {
    cancel(): void;
  }
}
