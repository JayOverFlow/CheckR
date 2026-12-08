import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(
  rootDir,
  'node_modules',
  'zxing-wasm',
  'dist',
  'reader',
  'zxing_reader.wasm',
);
const targetDir = path.join(rootDir, 'public', 'wasm');
const targetPath = path.join(targetDir, 'zxing_reader.wasm');

if (!existsSync(sourcePath)) {
  throw new Error(
    `Missing zxing-wasm reader binary at ${sourcePath}. Run pnpm install first.`,
  );
}

mkdirSync(targetDir, { recursive: true });
copyFileSync(sourcePath, targetPath);
