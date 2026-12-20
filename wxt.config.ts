import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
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
