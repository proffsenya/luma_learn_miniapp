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
build/bin/whisper-cli -m ggml-tiny.en.bin -l en -nt -ng -t 1 -f - < whisper.cpp-1.9.6/samples/jfk.wav > result.txt
grep -qi 'country' result.txt
echo 'Проверка двух одновременных распознаваний на тестовом аудио'
start=$SECONDS
for n in 1 2; do
  nice -n 5 build/bin/whisper-cli -m ggml-tiny.en.bin -l en -nt -ng -t 1 -f - \
    < whisper.cpp-1.9.6/samples/jfk.wav > "result-$n.txt" 2>"timings-$n.txt" &
  jobs[$n]=$!
done
for n in 1 2; do
  wait "${jobs[$n]}"
  grep -qi 'country' "result-$n.txt"
done
echo "Две записи обработаны за $((SECONDS-start)) с"

dest=/opt/luma/data/voice
install -d -m 0755 "$dest"
install -m 0644 ggml-tiny.en.bin "$dest/ggml-tiny.en.bin"
install -m 0755 build/bin/whisper-cli "$dest/whisper-cli"
cd /opt/luma
sudo -u luma test -r "$dest/ggml-tiny.en.bin"
sudo -u luma test -x "$dest/whisper-cli"
