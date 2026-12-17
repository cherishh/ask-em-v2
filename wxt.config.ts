import { defineConfig } from 'wxt'
import { siteMatches } from './src/shared/model'

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: "ask'em",
    default_locale: 'en',
    description: '__MSG_description__',
    permissions: ['storage', 'alarms'],
    host_permissions: [...siteMatches],
    optional_host_permissions: ['https://*/*'],
  },
})
