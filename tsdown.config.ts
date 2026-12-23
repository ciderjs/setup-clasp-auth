import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: { cli: 'src/cli.ts' },
    outDir: 'dist',
    format: ['esm', 'cjs'],
    platform: 'node',
    fixedExtension: true,
    shims: true,
    dts: false,
    clean: true,
    deps: {
      neverBundle: ['@inquirer/prompts', 'commander'],
    },
    publint: true,
  },
  {
    entry: {
      'action/main': 'src/action/main.ts',
      'action/post': 'src/action/post.ts',
    },
    outDir: 'dist',
    format: ['esm'],
    platform: 'node',
    fixedExtension: true,
    dts: false,
    clean: false,
    deps: {
      alwaysBundle: [/.*/],
    },
  },
]);
