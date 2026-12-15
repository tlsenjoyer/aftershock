import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/; their tests are not this checkout's.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
});
