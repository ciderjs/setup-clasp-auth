import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'dist',
    format: ['esm', 'cjs'],
    platform: 'node',
    fixedExtension: true,
    shims: true,
    dts: true,
    clean: true,
  },
  {
    entry: { cli: 'src/cli.ts' },
    outDir: 'dist',
    format: ['cjs'],
    platform: 'node',
    fixedExtension: true,
    shims: true,
    dts: false,
    clean: false,
    deps: {
      neverBundle: ['@inquirer/prompts', 'commander'],
    },
    publint: true,
  },
  {
    entry: {
      main: 'src/action/main.ts',
      post: 'src/action/post.ts',
    },
    outDir: 'dist/action',
    format: ['esm'],
    platform: 'node',
    fixedExtension: true,
    dts: false,
    clean: true,
    deps: {
      alwaysBundle: [/.*/],
    },
  },
]);
