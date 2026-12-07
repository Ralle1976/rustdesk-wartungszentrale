import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// The two presets of Next.js: core web vitals turns the rules that slow a page into errors, typescript adds the
// TypeScript rules. No rule of this project on top. What the presets report as an error is fixed, warnings stay.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // Generated and built output is not ours to lint.
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'src/generated/**', 'test-results/**', 'playwright-report/**']),
]);
