#!/bin/zsh
# 빌드 결과로 4MB flash 이미지를 만들고, gdb 대기 상태(-S)로 QEMU를 띄운다.
set -e
cd "$(dirname "$0")/../hardware/build"
source ~/.espressif/tools/activate_idf_v6.1.1.sh >/dev/null 2>&1
python -m esptool --chip esp32 merge-bin --output qemu_flash.bin --pad-to-size 4MB @flash_args >/dev/null
QEMU=$(ls ~/.espressif/tools/tools/qemu-xtensa/*/qemu/bin/qemu-system-xtensa | head -1)
pkill -f qemu-system-xtensa || true
echo "QEMU ready: waiting for gdb on :1234"
exec "$QEMU" -machine esp32 -nographic \
  -drive file=qemu_flash.bin,if=mtd,format=raw \
  -gdb tcp::1234 -S
