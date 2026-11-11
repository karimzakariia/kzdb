// B25 (C35): the '@' alias is the same one frontend/vite.config.js
// defines (frontend/src). Component tests import real pages, and pages
// import shared UI through '@/shared/...' — without this alias the
// transform fails to resolve those imports. Additive only: no existing
// import resolves '@' today, so nothing that passed before can change.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default {
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'frontend/src'),
    },
  },
  test: {
    include: ['tests/**/*.test.js'],
    globals: true,
    environment: 'node',
  },
};
