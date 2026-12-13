import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __APP_VERSION__: '"test"' },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'jsdom',
    env: { TZ: 'UTC' }, // app logic must not depend on the host TZ
  },
});
