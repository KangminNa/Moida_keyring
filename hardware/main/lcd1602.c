#include "lcd1602.h"

#include "driver/gpio.h"
#include "esp_rom_sys.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

/* ---- 1602A 병렬 4비트 배선 (실제 배선에 맞게 수정) ----
 * LCD 핀 → ESP32 GPIO
 *  RS(4) → LCD_RS      RW(5) → GND
 *  E (6) → LCD_E       D4~D7(11~14) → LCD_D4~D7
 *  VSS(1), K(16) → GND / VDD(2), A(15) → 5V / V0(3) → 가변저항(대비)
 *
 * [동작 원리]
 * 1602A(HD44780 컨트롤러)는 E 핀이 "1→0"으로 떨어지는 순간 D4~D7 값을 읽는다.
 * 4비트 모드라서 1바이트를 보낼 때 "상위 4비트 → 하위 4비트" 순서로 두 번 보낸다.
 * RS=0 이면 명령(command), RS=1 이면 글자 데이터(data)로 해석한다.
 */
#define LCD_RS 23   /* 0: 명령, 1: 글자 데이터 선택 */
#define LCD_E  22   /* Enable: 떨어지는 순간 LCD가 데이터를 읽음 */
#define LCD_D4 21   /* 데이터 비트 0 (4비트 모드에서는 D4~D7만 사용) */
#define LCD_D5 19   /* 데이터 비트 1 */
#define LCD_D6 18   /* 데이터 비트 2 */
#define LCD_D7 5    /* 데이터 비트 3 */

/* E 핀에 펄스(0→1→0)를 줘서 LCD가 현재 D4~D7 값을 읽게 한다.
 * 마지막 100us 대기는 LCD가 명령을 처리할 시간(대부분 명령은 ~40us). */
static void lcd_pulse_enable(void)
{
    gpio_set_level(LCD_E, 0);
    esp_rom_delay_us(2);
    gpio_set_level(LCD_E, 1);
    esp_rom_delay_us(2);
    gpio_set_level(LCD_E, 0);   /* 이 순간 LCD가 데이터를 래치 */
    esp_rom_delay_us(100);
}

/* 4비트(니블) 하나를 D4~D7 핀에 출력하고 E 펄스로 LCD에 전달한다.
 * nibble의 bit0→D4, bit1→D5, bit2→D6, bit3→D7 */
static void lcd_write4(uint8_t nibble)
{
    gpio_set_level(LCD_D4, (nibble >> 0) & 1);
    gpio_set_level(LCD_D5, (nibble >> 1) & 1);
    gpio_set_level(LCD_D6, (nibble >> 2) & 1);
    gpio_set_level(LCD_D7, (nibble >> 3) & 1);
    lcd_pulse_enable();
}

/* 1바이트를 LCD에 보낸다. rs=0이면 명령, rs=1이면 글자 데이터.
 * 4비트 모드이므로 상위 4비트를 먼저, 하위 4비트를 나중에 보낸다. */
static void lcd_send(uint8_t value, int rs)
{
    gpio_set_level(LCD_RS, rs);
    lcd_write4(value >> 4);     /* 상위 니블 */
    lcd_write4(value & 0x0F);   /* 하위 니블 */
}

/* LCD 명령을 보낸다.
 * 0x01(화면 지우기), 0x02(홈)는 처리에 약 1.5ms가 걸리므로 충분히 기다린다.
 * 주의: FreeRTOS 틱이 10ms(100Hz)라 vTaskDelay(3ms)는 0틱이 되어 대기가 사라진다.
 *       그래서 짧은 대기는 busy-wait인 esp_rom_delay_us를 쓴다. */
static void lcd_cmd(uint8_t cmd)
{
    lcd_send(cmd, 0);
    if (cmd <= 0x03) {
        esp_rom_delay_us(3000);
    }
}

/* LCD 초기화. 데이터시트가 정한 순서를 그대로 따른다.
 * 1) GPIO를 출력으로 설정
 * 2) 전원 안정화 대기 후 0x3을 3번 보내 8비트 모드로 리셋 (상태를 알 수 없으므로)
 * 3) 0x2를 보내 4비트 모드로 전환
 * 4) 기능/표시/입력 모드를 설정하고 화면을 지움 */
void lcd_init(void)
{
    const gpio_num_t pins[] = {LCD_RS, LCD_E, LCD_D4, LCD_D5, LCD_D6, LCD_D7};
    for (int i = 0; i < 6; i++) {
        gpio_reset_pin(pins[i]);
        gpio_set_direction(pins[i], GPIO_MODE_OUTPUT);
        gpio_set_level(pins[i], 0);
    }

    vTaskDelay(pdMS_TO_TICKS(50));      /* 전원 안정화 (40ms 이상 필요, 길어도 무방) */
    gpio_set_level(LCD_RS, 0);
    lcd_write4(0x03); esp_rom_delay_us(5000);   /* 1회차: 4.1ms 이상 대기 */
    lcd_write4(0x03); esp_rom_delay_us(150);    /* 2회차 */
    lcd_write4(0x03); esp_rom_delay_us(150);    /* 3회차 */
    lcd_write4(0x02);                           /* 4비트 모드 전환 */

    lcd_cmd(0x28);  /* Function set: 4비트 버스, 2줄 표시, 5x8 폰트 */
    lcd_cmd(0x0C);  /* Display ON, 커서 OFF, 깜빡임 OFF (0x0F면 커서 표시) */
    lcd_cmd(0x06);  /* Entry mode: 글자 쓸 때마다 커서가 오른쪽으로 이동 */
    lcd_cmd(0x01);  /* Clear display: 화면 전체 지우고 커서를 처음으로 */
}

/* 커서를 (col, row)로 옮긴다. col: 0~15, row: 0(윗줄) 또는 1(아랫줄).
 * DDRAM 주소: 윗줄은 0x00부터, 아랫줄은 0x40부터 시작한다. 0x80은 "주소 설정" 명령 비트. */
void lcd_set_cursor(uint8_t col, uint8_t row)
{
    lcd_cmd(0x80 | (col + (row ? 0x40 : 0x00)));
}

/* 문자열을 현재 커서 위치부터 한 글자씩 출력한다.
 * LCD 글자 ROM 코드 그대로 보낸다 (ASCII + 0xDF 같은 ROM 기호). */
void lcd_print(const char *s)
{
    while (*s) {
        lcd_send((uint8_t)*s++, 1);     /* rs=1: 글자 데이터 */
    }
}
