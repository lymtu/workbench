// Wails injects the runtime at this path in the desktop WebView.
declare module "*/wails/runtime.js" {
  export interface CancellablePromise<T> extends Promise<T> {
    cancel(): void;
  }
}
