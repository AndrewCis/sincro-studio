import type { SincroDesktopApi } from "../../desktop/src/contracts.js";

declare global {
  interface Window {
    sincro?: SincroDesktopApi;
  }
}

export {};
