import { builtinModules } from 'node:module';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const uiDependencies = ['react', 'react-dom', 'pixi.js', 'zustand', 'i18next', 'react-i18next', '@heroui/react', '@heroui/styles', '@phosphor-icons/react'];
const subpaths = (dependencies) => dependencies.map((name) => `${name}/*`);
const nodeDependencies = builtinModules.filter((name) => !name.startsWith('node:'));

const privateGameImports = ['@lineage/engine/*', '@lineage/game-data/*', '**/engine/src/**', '**/game-data/src/**', '**/game-data/packs/**', '**/game-data/schemas/**'];

export default [
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '.agents/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [...uiDependencies, ...nodeDependencies, 'bun'],
        patterns: [...subpaths(uiDependencies), 'node:*', 'bun:*'],
      }],
      'no-restricted-globals': [
        'error', 'window', 'document', 'localStorage', 'sessionStorage', 'indexedDB',
        'setInterval', 'setTimeout', 'requestAnimationFrame', 'performance', 'crypto',
        'Bun', 'process',
      ],
      'no-restricted-properties': ['error',
        { object: 'Math', property: 'random', message: 'Use the serializable DeterministicRng.' },
        { object: 'Date', property: 'now', message: 'Inject elapsed time and advance the fixed TICK_MS.' },
      ],
    },
  },
  {
    files: ['packages/game-data/src/**/*.ts', 'packages/game-data/schemas/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [...uiDependencies, '@lineage/engine', 'bun'],
        patterns: [...subpaths(uiDependencies), '@lineage/engine/*', '**/engine/src/**', 'bun:*'],
      }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: privateGameImports,
      }],
    },
  },
  {
    files: ['apps/web/src/{components,pages,store}/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': ['error', { property: 'exportState', message: 'Render read-only projections, not EngineState.' }],
      'no-restricted-imports': ['error', {
        patterns: privateGameImports,
        paths: [{ name: '@lineage/engine', importNames: ['GameEngine', 'serializeSave', 'deserializeSave', 'computeChecksum'] }],
      }],
    },
  },
];
