import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'examples/index': 'src/examples/index.ts',
    'study/index': 'src/study/index.ts',
    'study/server': 'src/study/server.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
});
