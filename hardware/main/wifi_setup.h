#pragma once

/* Wi-Fi 설정 AP + 웹 페이지를 시작한다.
 * - AP "ESP32-Setup" (http://192.168.4.1) 에서 SSID/비밀번호를 입력받아 접속
 * - 접속 성공 시 SSID, IP, RSSI 등을 콘솔에 출력
 * - 한 번 접속한 정보는 NVS에 저장되어 다음 부팅 때 자동 접속 */
void wifi_setup_start(void);
