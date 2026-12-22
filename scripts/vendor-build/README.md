# Rebuilding vendor/o200k.js

`vendor/o200k.js` is the o200k_base tokenizer from [gpt-tokenizer](https://github.com/niieani/gpt-tokenizer) 4.1.2 (MIT), bundled into one ES module with esbuild 0.28.1. It is the only generated file in TokenPulse; everything else ships exactly as written.

Tested on Ubuntu 24.04 with Node.js 22 and npm 10 (any OS with Node.js 18 or newer works):

```
cd scripts/vendor-build
npm install
npx esbuild entry.js --bundle --format=esm --outfile=o200k.js
sha256sum o200k.js
```

The result is byte-for-byte identical to `vendor/o200k.js`:
`67462841752fe18208ab505f809318f0a5190997e5db940f99fa8833202a825e`, the hash `scripts/audit.mjs` checks.
