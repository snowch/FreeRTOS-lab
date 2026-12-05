#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
expected=0adc196d4bd52a2d91102b525b0aafc1e14a2386
if [[ ! -d kernel/.git ]]; then
  git clone --depth 1 --branch V11.2.0 https://github.com/FreeRTOS/FreeRTOS-Kernel.git kernel
fi
[[ "$(git -C kernel rev-parse HEAD)" == "$expected" ]] || { echo "Wrong kernel revision" >&2; exit 1; }
[[ -z "$(git -C kernel status --porcelain)" ]] || { echo "Kernel checkout must be pristine" >&2; exit 1; }
(
  cd spike
  npm ci --ignore-scripts --no-audit --no-fund
  python3 bundle.py
  mkdir -p compiler-assets
  cp -r node_modules/@live-codes/clang-wasm/assets/bin compiler-assets/
  cp node_modules/@live-codes/clang-wasm/assets/runtime-manifest.v1.json compiler-assets/
  cat <<'SUMS' | ( cd compiler-assets && sha256sum -c - )
b1174438d9a67b7ff11e623541b9a0572c024a9e798084b9b021dd9da2da0874  bin/clang.wasm.gz
f842a9b5df3c6d326f0260bfd313c11c2e22bc8b8ae0387deede9a4af55779cd  bin/lld.wasm.gz
cbca9e27ceafbca840603a39fc71e4f83bfb085237c8eab84fd0401ac76806c7  bin/memfs.wasm.gz
195e8083bace1baf86014f134a210db354cd77825988eaac7d262161cf496c4f  bin/sysroot.tar.gz
SUMS
  ./node_modules/.bin/esbuild worker.mjs --bundle --format=esm --platform=browser --external:node:module --outfile=worker.bundle.mjs
)
printf '%s\n' 'Prepared locally only. Do not publish the generated assets; redistribution audit remains open.'
