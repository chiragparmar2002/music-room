import type { BackendConfig } from '../../manifest';

declare const __BACKEND__: BackendConfig;

/** From backend.config.json, filled in when the extension is built. */
export const backend = __BACKEND__;
