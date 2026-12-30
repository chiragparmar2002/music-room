// Turned into manifest.json by vite.config.ts.
export interface BackendConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  googleClientId: string;
  /** Only tests change this. */
  googleAuthUrl: string;
}

// Fixes the extension ID to filpafmlpjhcaehfpjaamnmmnngmdgkn on every computer.
// Google login depends on it, so do not change it. This is a public key, not a secret.
const key =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1U4wNweUuf6iJche9ItFUL1jt0HmnrOfrUvW2MYP7fs0IK9cQJdODOnCGONpoBVmFNOhdD3TCJz2y5MgFT0hJCPHIh/NxCZLnQcTwK6ZkagFbLnQCYwTDAeti1E6F7j4ac/20Ki0ynBvlZgQhesxVnVuJiAs19JlChY/Rbh8PXFtupaHqeju9hOaw8K2ZWEYjZ4meI/crborB14xQlcCJMs1at9YTB09GYMS83+NwcRyOMJ4yBtO/JQ9FE24CXGdNJwtmxOiZyXtLJs84l2Z+kgywP7mVq99P8J2qWf2XL/UT6qCSqQmMLANPNLvgjFjon20Fe16GRE3J9C3oSHCMwIDAQAB';

export function buildManifest(version: string, backend: BackendConfig): chrome.runtime.ManifestV3 {
  const api = new URL(backend.supabaseUrl).origin;
  const icons = { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' };
  return {
    manifest_version: 3,
    name: 'Team Music Room',
    description: 'A shared YouTube music queue for your team.',
    version,
    key,
    minimum_chrome_version: '120',
    icons,
    action: { default_title: 'Open Team Music Room', default_icon: icons },
    background: { service_worker: 'background.js', type: 'module' },
    side_panel: { default_path: 'sidepanel.html' },
    permissions: ['identity', 'sidePanel', 'storage'],
    // Needed to notice invite links.
    host_permissions: ['https://www.youtube.com/*'],
    content_security_policy: {
      extension_pages: [
        "default-src 'self'",
        "object-src 'none'",
        "img-src 'self' data: https://*.googleusercontent.com",
        `connect-src 'self' ${api} ${api.replace(/^http/, 'ws')}`,
      ].join('; '),
    },
  };
}
