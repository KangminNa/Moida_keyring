#pragma once

#include <stddef.h>

/* 키링 신원: 등록(앱 → 서버 POST /keyrings/claim)에 쓰는 값. 설계: docs/APP_DESIGN.md §4
 *
 * - serial:       "MK1-" + 칩 MAC 뒤 3바이트 (예: MK1-D5073C). 칩마다 고정, 공장 초기화해도 그대로
 * - claim secret: 32바이트 난수(base64url 43자). 키링의 "비밀번호". 처음 켤 때 만들어 NVS에 저장,
 *                 공장 초기화하면 새로 만든다 → 서버는 "새 주인"으로 보고 이전 데이터를 지운다
 *
 * secret은 BLE 보안 연결(숫자 확인 + 본딩)이 된 상대에게만 IDENTITY 특성으로 읽힌다 (ble_link.c). */

#include "sdkconfig.h"

/* 서버에 올라가는 하드웨어 정보 (화면 종류는 menuconfig > MOIDA KEY) */
#if CONFIG_MOIDA_DISPLAY_LCD1602
#define IDENTITY_HW_MODEL "esp32-lcd1602"
#define IDENTITY_DISPLAY  "lcd1602"
#else
#define IDENTITY_HW_MODEL "esp32-oled12864"
#define IDENTITY_DISPLAY  "oled128x64"
#endif

void identity_init(void);
const char *identity_serial(void);
const char *identity_secret(void);

/* 앱이 읽는 JSON: {"serial","claimSecret","hwModel","fwVersion","display"} (front DeviceIdentity와 같은 이름). 쓴 길이 */
size_t identity_json(char *out, size_t cap);

/* 공장 초기화: secret 재생성 + 위젯·BLE 본딩 삭제. 호출 뒤 재시작한다 */
void identity_factory_reset(void);
