idf_component_register(SRCS "main.c" "sh1106.c" "gfx.c" "display.c" "widget_store.c"
                            "protocol.c" "ble_link.c" "wifi_setup.c"
                    INCLUDE_DIRS "."
                    EMBED_TXTFILES "index.html"
                    PRIV_REQUIRES esp_driver_gpio esp_driver_i2c esp_rom esp_timer bt nvs_flash
                                  esp_wifi esp_netif esp_event esp_http_server)
