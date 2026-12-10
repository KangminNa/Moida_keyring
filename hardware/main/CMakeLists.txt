# 화면은 128x64 OLED(SH1106·SSD1306, menuconfig > MOIDA KEY). 한글 글꼴(fonts/moida_fonts.bin)을 함께 넣는다.
idf_component_register(SRCS "main.c" "widget_store.c" "protocol.c" "ble_link.c" "identity.c" "wifi_setup.c" "dev_reset.c"
                            "display_oled.c" "oled_panel.c" "oled_font.c" "gfx.c"
                    INCLUDE_DIRS "."
                    EMBED_TXTFILES "index.html"
                    EMBED_FILES "fonts/moida_fonts.bin"
                    PRIV_REQUIRES esp_driver_gpio esp_driver_i2c bootloader_support esp_app_format esp_rom esp_timer bt nvs_flash
                                  esp_wifi esp_netif esp_event esp_http_server)
