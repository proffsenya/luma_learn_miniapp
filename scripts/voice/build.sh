#!/usr/bin/env bash
# Emscripten 4.0.20. Pass a clean whisper.cpp v1.9.6 source directory.
set -euo pipefail
src=$(cd "$1" && pwd)
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
echo "Objects in $work"
cd "$src/ggml/src"
# Single threaded SIMD worker, no pthreads or cross-origin isolation required.
touch "$work/ggml-version.h"
flags=(-O3 -msimd128 -DNDEBUG -DGGML_USE_CPU -DGGML_USE_LLAMAFILE
  '-DGGML_VERSION="1.9.6"' '-DGGML_COMMIT="release"' '-DWHISPER_VERSION="1.9.6"'
  -I"$work" -I. -I../include -Iggml-cpu -I../../include)
objects=()
i=0
for file in *.c *.cpp ggml-cpu/*.{c,cpp} ggml-cpu/arch/wasm/quants.c ggml-cpu/{amx,tiled,llamafile}/*.cpp ../../src/whisper.cpp ../../src/aneforge/whisper-aneforge.cpp "$root/scripts/voice/device.cpp"; do
  name="$work/$i.o"
  objects+=("$name")
  case "$file" in
    *.cpp) em++ -std=c++17 "${flags[@]}" -c "$file" -o "$name" & ;;
    *) emcc "${flags[@]}" -c "$file" -o "$name" & ;;
  esac
  i=$((i+1))
  if ((i%4==0)); then wait; fi
done
wait
em++ -O3 -msimd128 "${objects[@]}" -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=worker \
 -sALLOW_MEMORY_GROWTH -sSTACK_SIZE=5242880 -sFILESYSTEM=0 -sEXPORTED_FUNCTIONS=_malloc,_free \
 -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAPF32 -sDYNAMIC_EXECUTION=0 -o "$root/public/whisper.js"
