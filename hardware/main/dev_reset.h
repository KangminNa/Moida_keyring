/* ⚠ 임시: 개발용 자동 초기화 — 출시 전에 걷어 낸다 (dev_reset.c 맨 위 참고) */
#pragma once

/* 새 펌웨어를 올린 뒤 처음 켤 때 키링을 초기화한다 (menuconfig > MOIDA KEY).
 * NVS를 읽는 다른 모듈(위젯 저장소·신원·BLE)보다 먼저, nvs_flash_init() 바로 뒤에 부른다. */
void dev_reset_check(void);
