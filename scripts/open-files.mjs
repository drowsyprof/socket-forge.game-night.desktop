// Signing the macOS app (@electron/osx-sign) opens every file in it at once to find binaries, and
// Forge's res folder has some 56,000: more than a build machine's open-file limit (EMFILE).
// graceful-fs (electron-builder's own dependency, through fs-extra) makes fs.open wait and retry
// instead. build-app.mjs imports this before it loads electron-builder.
import fs from 'node:fs';
import { createRequire } from 'node:module';

createRequire(import.meta.url)('graceful-fs').gracefulify(fs);
