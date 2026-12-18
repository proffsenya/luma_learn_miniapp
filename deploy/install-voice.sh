#!/usr/bin/env bash
# Ubuntu, run as root. Does not change service configuration.
set -euo pipefail
export LC_ALL=C.UTF-8
test "$(id -u)" = 0
cd /opt/luma
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends build-essential cmake ca-certificates curl
curl -fSL --retry 3 https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.9.6 -o src.tar.gz
echo '7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445  src.tar.gz' | sha256sum -c -
tar -xzf src.tar.gz --no-same-owner
curl -fSL --retry 3 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin -o ggml-tiny.en.bin
echo '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f  ggml-tiny.en.bin' | sha256sum -c -
cmake -S whisper.cpp-1.9.6 -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DWHISPER_BUILD_SERVER=OFF \
  -DGGML_OPENMP=OFF -DGGML_NATIVE=ON -DGGML_CCACHE=OFF
cmake --build build --target whisper-cli --parallel 1
# With stdin, whisper.cpp 1.9.6 otherwise inherits "-" as the output name
# and disables segment printing. No output file format is enabled.
sample=whisper.cpp-1.9.6/samples/jfk.wav
check_audio() {
  local n=$1
  if ! nice -n 5 build/bin/whisper-cli -m ggml-tiny.en.bin -l en -nt -ng -t 1 -of luma -f - \
      < "$sample" > "result-$n.txt" 2>"timings-$n.txt"; then
    echo "Не удалось запустить тест Whisper $n" >&2
    tail -n 10 "timings-$n.txt" >&2
    return 1
  fi
  if ! grep -qi 'country' "result-$n.txt"; then
    echo "Whisper не распознал тестовую запись $n. Полученный текст:" >&2
    head -c 500 "result-$n.txt" >&2
    tail -n 10 "timings-$n.txt" >&2
    return 1
  fi
}
echo 'Проверяю распознавание тестовой записи'
check_audio 0
echo 'Проверка двух одновременных распознаваний на тестовом аудио'
start=$SECONDS
check_audio 1 &
first=$!
check_audio 2 &
second=$!
failed=0
wait "$first" || failed=1
wait "$second" || failed=1
if ((failed)); then exit 1; fi
echo "Две записи обработаны за $((SECONDS-start)) с"

dest=/opt/luma/data/voice
install -d -m 0755 "$dest"
install -m 0644 ggml-tiny.en.bin "$dest/ggml-tiny.en.bin"
install -m 0755 build/bin/whisper-cli "$dest/whisper-cli"
cd /opt/luma
sudo -u luma test -r "$dest/ggml-tiny.en.bin"
sudo -u luma test -x "$dest/whisper-cli"
