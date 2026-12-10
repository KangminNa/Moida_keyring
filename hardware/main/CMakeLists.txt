# 화면 종류(menuconfig > MOIDA KEY)에 따라 드라이버를 고른다. OLED는 한글 글꼴(fonts/moida_fonts.bin)을 함께 넣는다.
set(srcs "main.c" "widget_store.c" "protocol.c" "ble_link.c" "identity.c" "wifi_setup.c")
set(embed "")
if(CONFIG_MOIDA_DISPLAY_LCD1602)
    list(APPEND srcs "display_lcd.c" "lcd1602.c")
else()
    list(APPEND srcs "display_oled.c" "oled_panel.c" "oled_font.c" "gfx.c")
    list(APPEND embed "fonts/moida_fonts.bin")
endif()

idf_component_register(SRCS ${srcs}
                    INCLUDE_DIRS "."
                    EMBED_TXTFILES "index.html"
                    EMBED_FILES ${embed}
                    PRIV_REQUIRES esp_driver_gpio esp_driver_i2c bootloader_support esp_app_format esp_rom esp_timer bt nvs_flash
                                  esp_wifi esp_netif esp_event esp_http_server)
