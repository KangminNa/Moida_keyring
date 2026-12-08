#pragma once

#include <stdbool.h>
#include <stdint.h>

/* 앱과 BLE로 연결하는 모듈 (NimBLE GATT 서버).
 * RX 특성으로 프레임을 받아 메시지로 조립한 뒤 protocol_handle()에 넘기고,
 * TX 특성으로 ACK/HELLO를 알린다. IDENTITY 특성(보안 연결 전용)으로 등록 정보를 준다. 규격: docs/ARCHITECTURE.md §5 */

#define BLE_DEVICE_NAME "MOIDA-KEY"

void ble_link_init(void);
bool ble_link_connected(void);

/* 등록 대기: 새 폰의 본딩(보안 연결)을 잠시 받는다. BOOT 버튼 짧게 누르기 */
void ble_link_open_pairing(void);
int  ble_link_pairing_seconds_left(void);

/* 보안 연결 중이면 화면에 띄울 6자리 확인 숫자 */
bool ble_link_pair_code(uint32_t *code);
