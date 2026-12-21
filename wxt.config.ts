import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  hooks: {
    // The content script is an unlisted script (entrypoints/page-bridge.ts says why), so it
    // is added to the manifest here: every top frame, from document_start.
    'build:manifestGenerated': (_wxt, manifest) => {
      manifest.content_scripts ??= [];
      manifest.content_scripts.push({
        matches: ['<all_urls>'],
        run_at: 'document_start',
        js: ['page-bridge.js'],
      });
    },
  },
  vite: () => ({
    plugins: [tailwindcss()],
    build: {
      // Extension pages load their chunks from the local package, so preloading gains
      // nothing; and Chromium refuses Vite's `<link rel="modulepreload" crossorigin>` for
      // extension resources ("cross-world extension resource mismatch"), logging two
      // warnings per chunk on every page load (#7).
      modulePreload: false,
    },
  }),
  dev: {
    server: {
      port: 3456,
    },
  },
  // The Firefox sources zip (for AMO review) carries what the build needs, not the docs,
  // tests, scripts or local test output.
  zip: {
    excludeSources: [
      'docs/**',
      'e2e/**',
      'scripts/**',
      'test-results/**',
      'playwright-report/**',
      '**/*.log',
    ],
  },
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    action: {
      default_title: '__MSG_extName__',
    },
    // No web_accessible_resources: a page must not be able to load or probe any extension
    // file. On Chrome the background injects nostr-provider.js into the pages that may have
    // window.nostr (scripting + host access, which the <all_urls> content script already
    // implies for the install prompt); Firefox defines window.nostr from the content script.
    permissions:
      browser === 'firefox' ? ['storage', 'tabs'] : ['storage', 'tabs', 'windows', 'scripting'],
    ...(browser !== 'firefox' && { host_permissions: ['<all_urls>'] }),
    // Extension pages load images only from the extension or data: URLs: profile pictures are
    // fetched once by the background (lib/avatar.ts), not on every popup open. No default-src
    // or connect-src: the background is an extension page too and needs its relay sockets.
    // No upgrade-insecure-requests (part of Firefox's default policy): on Firefox it turned a
    // relay on this computer, ws://localhost, into wss:// and broke it. The code itself allows
    // only wss://, or ws:// to loopback (and to the user's own network if they turn that on,
    // lib/local-network.ts), for relays (lib/relay-url.ts) and https for pictures.
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data:",
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: '@bunker46-extension',
          data_collection_permissions: {
            required: ['none'],
            optional: [],
          },
        },
        // Offers the extension on Firefox for Android (AMO lists it there only with this
        // key). 142 is the first Android release that reads data_collection_permissions;
        // everything else used (MV3, action, tabs) is older. The permission prompt opens
        // as a tab there, since Android has no windows API (see lib/prompt-surface.ts).
        gecko_android: {
          strict_min_version: '142.0',
        },
      },
    }),
  }),
});
