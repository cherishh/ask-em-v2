import { defineConfig } from 'wxt'
import { ARCHIVE_ORIGIN } from './src/shared/endpoint'

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: 'AskEm 2',
    description: '用原生网页广播提问，将关联对话保存在自己的云端。',
    permissions: ['storage', 'alarms'],
    host_permissions: [
      ARCHIVE_ORIGIN + '/*',
      'https://chatgpt.com/*',
      'https://claude.ai/*',
      'https://gemini.google.com/*',
    ],
  },
})
