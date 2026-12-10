"""MOIDA KEY 전원 보드: 부품과 연결(넷리스트)의 단일 원본.

gen_board.py가 이 파일을 읽어 KiCad 기판을 만들고, BOM·CPL도 여기서 나온다.
좌표는 기판 왼쪽 위 모서리 기준 mm, 회전은 KiCad 기준(반시계, 도).
"""

# 넷 이름
VBUS = "VBUS"          # USB-C 5V (충전 입력)
GND = "GND"            # 시스템 GND = 보호회로 뒤쪽(P-)
VBAT = "VBAT"          # 배터리 +
BATN = "BAT-"          # 배터리 - (보호회로 앞쪽, 시스템 GND와 다름)
VSYS = "VSYS"          # 파워패스 출력: USB가 있으면 USB, 없으면 배터리
V33 = "+3V3"
EN = "LDO_EN"
PROG = "PROG"
CHRG = "CHRG"
STDBY = "STDBY"
LED_R = "LED_R_A"
LED_G = "LED_G_A"
CC1 = "CC1"
CC2 = "CC2"
DWVCC = "DW_VCC"
DWCS = "DW_CS"
OD = "OD"
OC = "OC"
FETD = "FET_D"
SDA = "SDA"
SCL = "SCL"
BATADC = "BAT_ADC"

FP = "/usr/share/kicad/footprints/"

# ref, (lib, footprint), x, y, rot, value, lcsc, {pad: net}, assembly(True=JLC 조립, False=직접 납땜)
R0603 = ("Resistor_SMD", "R_0603_1608Metric")
C0603 = ("Capacitor_SMD", "C_0603_1608Metric")
L0603 = ("LED_SMD", "LED_0603_1608Metric")

PARTS = [
    # --- USB-C 충전 입력 (D+/D-는 연결 안 함: 충전 전용) ---
    ("J1", ("Connector_USB", "USB_C_Receptacle_HRO_TYPE-C-31-M-12"), 9.0, 30.4, 0, "TYPE-C-31-M-12", "C165948",
     {"A4": VBUS, "B9": VBUS, "A9": VBUS, "B4": VBUS, "A1": GND, "B12": GND, "A12": GND, "B1": GND,
      "A5": CC1, "B5": CC2, "S1": GND}, True),
    ("R1", R0603, 7.75, 22.4, 90, "5.1k", "C23186", {"1": CC1, "2": GND}, True),
    ("R2", R0603, 10.75, 22.4, 90, "5.1k", "C23186", {"1": CC2, "2": GND}, True),
    ("C1", C0603, 13.3, 20.6, 0, "10uF", "C19702", {"1": VBUS, "2": GND}, True),

    # --- 충전 IC TP4056 (TEMP=GND: 배터리 온도 감지 안 씀, CE=VBUS: 항상 충전 허용) ---
    ("U1", ("Package_SO", "SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.3mm"), 14.9, 16.0, 0, "TP4056", "C16581",
     {"1": GND, "2": PROG, "3": GND, "4": VBUS, "5": VBAT, "6": STDBY, "7": CHRG, "8": VBUS, "9": GND}, True),
    ("R3", R0603, 9.6, 15.365, 0, "4.7k", "C23162", {"1": GND, "2": PROG}, True),   # 충전 전류 약 250mA
    ("C2", C0603, 19.7, 19.5, 270, "10uF", "C19702", {"1": VBAT, "2": GND}, True),
    ("D1", L0603, 20.2, 15.365, 0, "LED red 0603", "C2286", {"1": CHRG, "2": LED_R}, True),
    ("R4", R0603, 23.2, 15.365, 0, "1k", "C21190", {"1": LED_R, "2": VBUS}, True),
    ("D2", L0603, 20.2, 17.0, 0, "LED green 0603", "C72043", {"1": STDBY, "2": LED_G}, True),
    ("R5", R0603, 23.2, 17.0, 0, "1k", "C21190", {"1": LED_G, "2": VBUS}, True),

    # --- 파워패스: USB가 꽂히면 USB로 동작(배터리는 충전만), 빠지면 배터리로 ---
    ("Q2", ("Package_TO_SOT_SMD", "SOT-23"), 27.2, 19.6, 180, "AO3401A", "C15127", {"1": VBUS, "2": VSYS, "3": VBAT}, True),
    ("D3", ("Diode_SMD", "D_SOD-123"), 30.4, 19.4, 270, "B5819W", "C8598", {"1": VSYS, "2": VBUS}, True),
    ("R8", R0603, 23.2, 21.0, 90, "100k", "C25803", {"1": VBUS, "2": GND}, True),

    # --- 배터리 보호 DW01A + 8205A (과충전·과방전·단락 차단) ---
    ("U2", ("Package_TO_SOT_SMD", "SOT-23-6"), 36.0, 20.8, 90, "DW01A", "C351410",
     {"1": OD, "2": DWCS, "3": OC, "5": DWVCC, "6": BATN}, True),
    ("Q1", ("Package_SO", "TSSOP-8_4.4x3mm_P0.65mm"), 36.0, 25.0, 0, "FS8205A", "C908265",
     {"2": BATN, "3": BATN, "4": OD, "5": OC, "6": GND, "7": GND}, True),   # 1·8번(공통 드레인)은 내부 연결
    ("C3", C0603, 35.6, 17.9, 180, "100nF", "C14663", {"1": DWVCC, "2": BATN}, True),
    ("R6", R0603, 38.6, 17.9, 0, "100", "C22775", {"1": DWVCC, "2": VBAT}, True),
    ("R7", R0603, 40.6, 27.2, 90, "1k", "C21190", {"1": DWCS, "2": GND}, True),
    ("J2", ("Connector_JST", "JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical"), 37.0, 30.5, 180, "BATTERY", "",
     {"1": VBAT, "2": BATN}, False),
    ("TP1", ("TestPoint", "TestPoint_Pad_2.0x2.0mm"), 41.5, 30.5, 0, "B+", "", {"1": VBAT}, False),
    ("TP2", ("TestPoint", "TestPoint_Pad_2.0x2.0mm"), 31.0, 30.5, 0, "B-", "", {"1": BATN}, False),

    # --- 3.3V LDO + 전원 스위치 (스위치는 LDO의 EN만 켜고 끔: 스위치에 전류가 거의 안 흐름) ---
    ("U3", ("Package_TO_SOT_SMD", "SOT-23-5"), 42.6, 12.0, 180, "ME6211C33", "C82942",
     {"1": VSYS, "2": GND, "3": EN, "5": V33}, True),
    ("C4", C0603, 44.9, 18.2, 90, "10uF", "C19702", {"1": GND, "2": VSYS}, True),
    ("C5", C0603, 38.9, 12.95, 0, "10uF", "C19702", {"1": GND, "2": V33}, True),
    ("SW1", ("Button_Switch_SMD", "SW_SPDT_PCM12"), 47.8, 12.0, 90, "PCM12SMTR", "C221841",
     {"1": VSYS, "2": EN, "3": GND}, True),

    # --- 배터리 전압 측정: VBAT/2 → ESP32 GPIO34 ---
    ("R10", R0603, 39.4, 7.0, 0, "100k", "C25803", {"1": BATADC, "2": VBAT}, True),
    ("R11", R0603, 36.8, 8.3, 270, "100k", "C25803", {"1": BATADC, "2": GND}, True),
    ("C6", C0603, 34.8, 8.3, 270, "100nF", "C14663", {"1": BATADC, "2": GND}, True),

    # --- I2C 풀업 + OLED 전원 바이패스 ---
    ("R12", R0603, 14.8, 4.4, 0, "4.7k", "C23162", {"1": SDA, "2": V33}, True),
    ("R13", R0603, 6.6, 6.0, 0, "4.7k", "C23162", {"1": V33, "2": SCL}, True),
    ("C7", C0603, 2.0, 7.0, 90, "100nF", "C14663", {"1": GND, "2": V33}, True),

    # --- 커넥터: OLED 소켓(모듈 핀 순서 VCC GND SCK SDA), ESP32 연결 헤더 ---
    ("J3", ("Connector_PinSocket_2.54mm", "PinSocket_1x04_P2.54mm_Vertical"), 3.5, 2.8, 90, "OLED", "",
     {"1": V33, "2": GND, "3": SCL, "4": SDA}, False),
    ("J4", ("Connector_PinHeader_2.54mm", "PinHeader_1x05_P2.54mm_Vertical"), 28.0, 2.8, 90, "ESP32", "",
     {"1": SDA, "2": SCL, "3": GND, "4": V33, "5": BATADC}, False),

    ("H1", ("MountingHole", "MountingHole_2.2mm_M2"), 46.5, 3.5, 0, "M2", "", {}, False),
    ("H2", ("MountingHole", "MountingHole_2.2mm_M2"), 22.0, 30.0, 0, "M2", "", {}, False),
]

BOARD_W = 50.0
BOARD_H = 34.0
