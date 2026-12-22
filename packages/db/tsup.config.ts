import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', 'study/index': 'src/study/index.ts' },
  format: ['esm'],
  dts: true,
  clean: true,
});
