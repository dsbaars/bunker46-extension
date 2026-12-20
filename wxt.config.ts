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
    permissions: browser === 'firefox' ? ['storage', 'tabs'] : ['storage', 'tabs', 'windows'],
    web_accessible_resources: [
      {
        resources: ['nostr-provider.js'],
        matches: ['<all_urls>'],
      },
    ],
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: '@bunker46-extension',
          data_collection_permissions: {
            required: ['none'],
            optional: [],
          },
        },
      },
    }),
  }),
});
