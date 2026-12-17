import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only this checkout's tests: Claude Code session worktrees live under .claude/worktrees/.
    include: ['test/**/*.test.ts'],
  },
});
