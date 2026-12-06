#pragma once

#include <stdbool.h>

/* 앱과 BLE로 연결하는 모듈 (NimBLE GATT 서버).
 * RX 특성으로 프레임을 받아 메시지로 조립한 뒤 protocol_handle()에 넘기고,
 * TX 특성으로 ACK/HELLO를 알린다. 규격: docs/ARCHITECTURE.md §5 */

#define BLE_DEVICE_NAME "MOIDA-KEY"

void ble_link_init(void);
bool ble_link_connected(void);
