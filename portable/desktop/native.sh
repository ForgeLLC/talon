#!/usr/bin/env bash
set -euo pipefail
stage="$(mktemp -d)"
mkdir -p dist/native
curl -fsSL --retry 3 --max-time 180 https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.8.2 -o "$stage/source.tgz"
echo "bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077  $stage/source.tgz" | shasum -a 256 -c -
tar xzf "$stage/source.tgz" -C "$stage"
src="$stage/whisper.cpp-1.8.2"
cp portable/desktop/voice.cpp "$src/talon-voice.cpp"
cat >> "$src/CMakeLists.txt" <<'CMAKE'

add_executable(talon-voice talon-voice.cpp)
target_compile_features(talon-voice PRIVATE cxx_std_17)
target_link_libraries(talon-voice PRIVATE whisper)
CMAKE
cmake -S "$src" -B "$stage/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_METAL=OFF -DGGML_OPENMP=OFF -DGGML_BLAS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_AVX2=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_AVX=OFF
cmake --build "$stage/build" --target whisper-cli talon-voice --parallel 3
cp "$stage/build/bin/talon-voice" "$stage/build/bin/whisper-cli" dist/native/
if [[ "$(uname)" == Darwin ]]; then
  swiftc -O portable/desktop/action.swift -o dist/native/talon-action
  swiftc -O portable/desktop/system.swift -o dist/native/talon-system
  swiftc -O portable/desktop/access.swift -o dist/native/talon-access
  swiftc -O portable/desktop/ocr.swift -o dist/native/talon-ocr
else
  cc -std=c11 -O2 -Wall -Wextra -Werror portable/desktop/action.c -o dist/native/talon-action $(pkg-config --cflags --libs gio-2.0)
fi
if [[ "${CI:-}" == true ]]; then
  curl -fsSL --retry 3 --max-time 360 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -o "$stage/voice.bin"
  echo "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe  $stage/voice.bin" | shasum -a 256 -c -
  dist/native/whisper-cli -m "$stage/voice.bin" -l en -nt -np -ng -of transcript -f - < "$src/samples/jfk.wav" > "$stage/speech.txt"
  grep -qi "country" "$stage/speech.txt"
  python3 -c 'import wave,sys; f=wave.open(sys.argv[1]); a=f.readframes(f.getnframes()); sys.stdout.buffer.write((("en %d\n"%(len(a)//2)).encode()+a)*2)' "$src/samples/jfk.wav" | dist/native/talon-voice "$stage/voice.bin" > "$stage/warm.txt"
  test "$(grep -ic country "$stage/warm.txt")" = 2
fi
