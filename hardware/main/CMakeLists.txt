idf_component_register(SRCS "main.c" "lcd1602.c" "display.c" "widget_store.c"
                            "protocol.c" "ble_link.c" "identity.c" "wifi_setup.c"
                    INCLUDE_DIRS "."
                    EMBED_TXTFILES "index.html"
                    PRIV_REQUIRES esp_driver_gpio bootloader_support esp_app_format esp_rom esp_timer bt nvs_flash
                                  esp_wifi esp_netif esp_event esp_http_server)
