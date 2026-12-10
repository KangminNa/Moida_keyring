"""MOIDA KEY 키링 본체 기판: 부품과 연결(넷리스트)의 단일 원본.

ESP32-WROOM-32E, USB-C(충전 + 펌웨어 업로드), 1셀 LiPo 충전·보호, 3.3V LDO,
1.3" OLED 모듈(직접 납땜), 버튼 1개, 전원 스위치를 한 장에 올린다. 점퍼선이 없다.

좌표는 기판 왼쪽 위 모서리 기준 mm, 회전은 KiCad 기준(도).
기판 윗면: 위쪽 34mm는 OLED 모듈이 2.5mm 위에 떠서 덮는 자리라 낮은 SMD 부품만 둔다.
아래쪽 20mm에는 ESP32 모듈(안테나는 오른쪽 끝), USB-C, 버튼이 있다. 배터리는 뒷면에 붙인다.
"""

# ---- 넷 이름 ----
VBUS = "VBUS"            # USB-C 5V
GND = "GND"              # 시스템 GND (보호회로 뒤쪽)
VBAT = "VBAT"            # 배터리 +
BATN = "BAT-"            # 배터리 - (보호회로 앞쪽)
VSYS = "VSYS"            # 파워패스 출력: USB가 있으면 USB, 없으면 배터리
V33 = "+3V3"             # ESP32·OLED 전원
V33U = "+3V3_USB"        # CH340 전용 3.3V (USB가 꽂혔을 때만 켜짐)
EN = "LDO_EN"
PROG = "PROG"
CHRG = "CHRG"            # TP4056 충전 중(open drain, Low) → GPIO32
STDBY = "STDBY"          # TP4056 충전 완료(open drain, Low) → GPIO33
CC1, CC2 = "CC1", "CC2"
DP, DM = "USB_D+", "USB_D-"
DWVCC, DWCS, OD, OC = "DW_VCC", "DW_CS", "OD", "OC"
SDA, SCL = "SDA", "SCL"  # GPIO25, GPIO26 (모듈 윗줄 핀이라 OLED까지 짧다. 펌웨어 menuconfig에서 바꿈)
BATADC = "BAT_ADC"       # VBAT/2 → GPIO34
VBSENSE = "VBUS_SENSE"   # VBUS/2 → GPIO35 (USB 꽂힘 감지)
ESP_EN = "ESP_EN"
IO0 = "IO0"              # 버튼 + 부트 모드
TXD0 = "TXD0"            # ESP32 → CH340
RXD0 = "RXD0"            # CH340 → ESP32
CH_RX = "CH_RXD"         # 직렬 저항 뒤 CH340 RXD
DTR, RTS = "DTR", "RTS"
Q3B, Q4B = "Q3_B", "Q4_B"

FP = "/usr/share/kicad/footprints/"

R0603 = ("Resistor_SMD", "R_0603_1608Metric")
C0603 = ("Capacitor_SMD", "C_0603_1608Metric")
C0805 = ("Capacitor_SMD", "C_0805_2012Metric")
SOT23 = ("Package_TO_SOT_SMD", "SOT-23")
SOT235 = ("Package_TO_SOT_SMD", "SOT-23-5")

# LCSC 번호 (기본 수동 부품)
R5K1, R4K7, R10K, R100K, R1K, R100 = "C23186", "C23162", "C25804", "C25803", "C21190", "C22775"
C100N, C1U, C10U, C22U = "C14663", "C15849", "C19702", "C45783"

# ESP32-WROOM-32E 핀 (KiCad RF_Module:ESP32-WROOM-32 번호. 39번은 바닥 GND 패드)
ESP_PINS = {"1": GND, "2": V33, "3": ESP_EN, "6": BATADC, "7": VBSENSE, "8": CHRG, "9": STDBY,
            "10": SDA, "11": SCL, "15": GND, "25": IO0, "34": RXD0, "35": TXD0, "38": GND, "39": GND}

# ref, (lib, footprint), x, y, rot, value, lcsc, {pad: net}, assembly(True=JLC 조립, False=직접 납땜)
PARTS = [
    # ===== 아래쪽: ESP32 모듈, USB-C, 버튼 =====
    # 회전 270: 안테나가 오른쪽 끝(x=40)에 오고, 1~14번 핀이 위(OLED 쪽)를 본다
    ("U6", ("RF_Module", "ESP32-WROOM-32"), 24.25, 44.5, 270, "ESP32-WROOM-32E-N4", "C701341", ESP_PINS, True),
    ("J1", ("Connector_USB", "USB_C_Receptacle_HRO_TYPE-C-31-M-12"), 6.9, 52.4, 0, "TYPE-C-31-M-12", "C165948",
     {"A4": VBUS, "B9": VBUS, "A9": VBUS, "B4": VBUS, "A1": GND, "B12": GND, "A12": GND, "B1": GND,
      "A5": CC1, "B5": CC2, "A6": DP, "B6": DP, "A7": DM, "B7": DM, "S1": GND}, True),
    ("SW2", ("Button_Switch_SMD", "SW_Push_1P1T_XKB_TS-1187A"), 7.0, 41.6, 0, "TS-1187A-B-A-B", "C318884",
     {"1": IO0, "2": GND}, True),
    ("R1", R0603, 1.4, 45.6, 90, "5.1k", R5K1, {"1": CC1, "2": GND}, True),
    ("R2", R0603, 12.6, 45.6, 90, "5.1k", R5K1, {"1": CC2, "2": GND}, True),
    ("R22", R0603, 12.6, 38.6, 90, "10k", R10K, {"1": V33, "2": IO0}, True),

    # ===== OLED 모듈 (VCC GND SCK SDA), 직접 납땜 =====
    ("J3", ("Connector_PinHeader_2.54mm", "PinHeader_1x04_P2.54mm_Vertical"), 16.19, 2.0, 90, "OLED 1.3in", "",
     {"1": V33, "2": GND, "3": SCL, "4": SDA}, False),
    ("R12", R0603, 12.4, 2.0, 0, "4.7k", R4K7, {"1": SDA, "2": V33}, True),
    ("R13", R0603, 12.4, 3.8, 0, "4.7k", R4K7, {"1": SCL, "2": V33}, True),
    ("C7", C0603, 27.4, 2.0, 0, "100nF", C100N, {"1": V33, "2": GND}, True),

    # ===== 전원 스위치 + 3.3V LDO =====
    # 스위치는 LDO EN만 켠다. USB가 꽂히면 D5로 EN이 켜져 스위치와 상관없이 동작한다(업로드·충전 화면).
    ("SW1", ("Button_Switch_SMD", "SW_SPDT_PCM12"), 2.2, 10.0, 270, "PCM12SMTR", "C221841",
     {"1": VSYS, "2": EN}, True),
    ("U3", SOT235, 8.4, 8.0, 0, "AP2112K-3.3", "C51118", {"1": VSYS, "2": GND, "3": EN, "5": V33}, True),
    ("C4", C0603, 8.4, 4.8, 0, "10uF", C10U, {"1": VSYS, "2": GND}, True),
    ("C5", C0805, 8.4, 11.4, 0, "22uF", C22U, {"1": V33, "2": GND}, True),
    ("R9", R0603, 5.8, 14.6, 90, "100k", R100K, {"1": EN, "2": GND}, True),
    ("D5", ("Diode_SMD", "D_SOD-123"), 10.0, 14.6, 0, "1N4148W", "C81598", {"1": EN, "2": VBUS}, True),

    # ===== 충전 TP4056 (250mA급) + 파워패스 =====
    ("U1", ("Package_SO", "SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.3mm"), 27.0, 9.0, 0, "TP4056", "C16581",
     {"1": GND, "2": PROG, "3": GND, "4": VBUS, "5": VBAT, "6": STDBY, "7": CHRG, "8": VBUS, "9": GND}, True),
    ("R3", R0603, 22.4, 9.0, 90, "5.1k", R5K1, {"1": GND, "2": PROG}, True),    # 1200/5.1k = 약 235mA
    ("C1", C0603, 27.0, 4.6, 0, "10uF", C10U, {"1": VBUS, "2": GND}, True),
    ("C2", C0603, 31.8, 9.0, 90, "10uF", C10U, {"1": VBAT, "2": GND}, True),
    ("Q2", SOT23, 27.0, 14.8, 0, "AO3401A", "C15127", {"1": VBUS, "2": VSYS, "3": VBAT}, True),
    ("D3", ("Diode_SMD", "D_SOD-123"), 31.8, 14.6, 90, "B5819W", "C8598", {"1": VSYS, "2": VBUS}, True),
    ("R8", R0603, 23.0, 14.8, 90, "100k", R100K, {"1": VBUS, "2": GND}, True),
    ("R20", R0603, 35.2, 4.6, 0, "100k", R100K, {"1": CHRG, "2": V33}, True),
    ("R21", R0603, 35.2, 6.4, 0, "100k", R100K, {"1": STDBY, "2": V33}, True),
    ("R18", R0603, 35.2, 9.6, 0, "100k", R100K, {"1": VBUS, "2": VBSENSE}, True),
    ("R19", R0603, 35.2, 11.4, 0, "100k", R100K, {"1": VBSENSE, "2": GND}, True),

    # ===== 배터리 보호 DW01A + FS8205A =====
    ("U2", ("Package_TO_SOT_SMD", "SOT-23-6"), 18.0, 21.0, 0, "DW01A", "C351410",
     {"1": OD, "2": DWCS, "3": OC, "5": DWVCC, "6": BATN}, True),
    ("Q1", ("Package_SO", "TSSOP-8_4.4x3mm_P0.65mm"), 25.0, 21.0, 0, "FS8205A", "C908265",
     {"2": BATN, "3": BATN, "4": OD, "5": OC, "6": GND, "7": GND}, True),
    ("C3", C0603, 18.0, 17.8, 0, "100nF", C100N, {"1": DWVCC, "2": BATN}, True),
    ("R6", R0603, 14.8, 17.8, 0, "100", R100, {"1": DWVCC, "2": VBAT}, True),
    ("R7", R0603, 18.0, 24.2, 0, "1k", R1K, {"1": DWCS, "2": GND}, True),
    # 배터리 선 납땜 구멍. 뒷면 배터리 자리(y 3.5~28.5) 밖에 둔다: 납땜 자국이 배터리를 누르지 않게
    ("J2", ("Connector_PinHeader_2.54mm", "PinHeader_1x02_P2.54mm_Vertical"), 17.6, 32.0, 90, "BATTERY", "",
     {"1": VBAT, "2": BATN}, False),

    # ===== 배터리 전압 측정 (VBAT/2 → GPIO34) =====
    ("R10", R0603, 22.6, 27.4, 90, "100k", R100K, {"1": VBAT, "2": BATADC}, True),
    ("R11", R0603, 24.4, 31.0, 0, "100k", R100K, {"1": BATADC, "2": GND}, True),
    ("C6", C0603, 24.4, 32.8, 0, "100nF", C100N, {"1": BATADC, "2": GND}, True),

    # ===== ESP32 전원·리셋 =====
    ("C8", C0603, 31.2, 31.4, 90, "100nF", C100N, {"1": V33, "2": GND}, True),
    ("C14", C0805, 33.0, 28.6, 90, "10uF", "C15850", {"1": V33, "2": GND}, True),
    ("R17", R0603, 28.4, 31.4, 90, "10k", R10K, {"1": V33, "2": ESP_EN}, True),
    ("C13", C0603, 28.4, 33.95, 0, "1uF", C1U, {"1": ESP_EN, "2": GND}, True),

    # ===== USB-시리얼 CH340C + 자동 리셋 =====
    # CH340은 USB가 꽂혔을 때만 켜지는 별도 3.3V(XC6206)로 돌린다: 배터리로 쓸 때 전류를 먹지 않는다.
    ("U4", ("Package_SO", "SOIC-16_3.9x9.9mm_P1.27mm"), 10.0, 26.0, 0, "CH340C", "C84681",
     {"1": GND, "2": RXD0, "3": CH_RX, "4": V33U, "5": DP, "6": DM, "13": DTR, "14": RTS, "16": V33U}, True),
    ("C9", C0603, 10.0, 19.8, 0, "100nF", C100N, {"1": V33U, "2": GND}, True),
    ("U5", SOT23, 2.6, 22.6, 90, "XC6206P332MR", "C5446", {"1": GND, "2": V33U, "3": VBUS}, True),
    ("C10", C0603, 2.4, 18.6, 90, "1uF", C1U, {"1": VBUS, "2": GND}, True),
    ("C11", C0603, 2.4, 26.6, 90, "1uF", C1U, {"1": V33U, "2": GND}, True),
    ("R14", R0603, 14.6, 31.8, 90, "4.7k", R4K7, {"1": TXD0, "2": CH_RX}, True),   # CH340이 꺼져 있을 때 새는 전류 제한
    # DevKitC와 같은 회로: DTR/RTS 조합으로 EN·IO0을 움직여 자동으로 다운로드 모드에 들어간다
    ("Q3", SOT23, 2.6, 30.2, 90, "MMBT3904", "C20526", {"1": Q3B, "2": RTS, "3": ESP_EN}, True),
    ("Q4", SOT23, 2.6, 34.4, 90, "MMBT3904", "C20526", {"1": Q4B, "2": DTR, "3": IO0}, True),
    ("R15", R0603, 14.6, 24.0, 90, "10k", R10K, {"1": DTR, "2": Q3B}, True),
    ("R16", R0603, 14.6, 27.8, 90, "10k", R10K, {"1": RTS, "2": Q4B}, True),
]

BOARD_W = 40.0
BOARD_H = 56.0
