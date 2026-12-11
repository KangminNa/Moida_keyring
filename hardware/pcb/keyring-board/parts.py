"""MOIDA KEY 키링 본체 기판: 부품과 연결(넷리스트)의 단일 원본.

ESP32-WROOM-32E, USB-C(펌웨어 업로드 전용), AAA 건전지 2개 → 3.3V 승압(TPS61023),
1.3" OLED 모듈, 버튼 1개, 전원 스위치를 한 장에 올린다. 점퍼선이 없다.
v2.1: 손납땜 0개. OLED는 암 소켓(J3)에 꽂고, 건전지 홀더는 JST PH 플러그를 J2에 꽂는다.
J2·J3까지 전부 JLC가 조립한다(J3은 구멍 부품이라 수작업 조립비가 붙는다).

좌표는 기판 왼쪽 위 모서리 기준 mm, 회전은 KiCad 기준(도).
기판 윗면: 위쪽 34mm는 OLED 모듈이 2.5mm 위에 떠서 덮는 자리라 낮은 SMD 부품만 둔다.
아래쪽 20mm에는 ESP32 모듈(안테나는 오른쪽 끝), USB-C, 버튼이 있다.
건전지 홀더(AAA×2, JST PH 플러그 달린 것)는 케이스 뒷판에 붙이고,
플러그를 기판의 슬롯(SLOT)으로 올려 앞면 J2에 꽂는다.
"""

# ---- 넷 이름 ----
VBUS = "VBUS"            # USB-C 5V (CH340 전용 LDO에만 간다)
GND = "GND"              # 시스템 GND = 건전지 -
BATIN = "BAT_IN"         # 건전지 + (역삽입 보호 FET 앞)
VBAT = "VBAT"            # 역삽입 보호 뒤 건전지 전압 1.8~3.2V (리튬 AAA면 3.6V)
BSW = "BST_SW"           # 승압 스위칭 노드 (인덕터 ↔ TPS61023 SW)
BEN = "BST_EN"           # 승압 켜기: 전원 스위치가 VBAT(켜짐) 또는 GND(꺼짐)에 붙인다
FB = "BST_FB"            # 승압 출력 전압 설정 (0.6V 기준)
V33 = "+3V3"             # ESP32·OLED 전원 (승압 출력)
V33U = "+3V3_USB"        # CH340 전용 3.3V (USB가 꽂혔을 때만 켜짐)
CC1, CC2 = "CC1", "CC2"
DP, DM = "USB_D+", "USB_D-"
SDA, SCL = "SDA", "SCL"  # GPIO25, GPIO26 (모듈 윗줄 핀이라 OLED까지 짧다. 펌웨어 menuconfig에서 바꿈)
BATADC = "BAT_ADC"       # VBAT/2 → GPIO34 (2.0V 아래면 펌웨어가 딥슬립)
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
R5K1, R4K7, R10K, R100K, R22K = "C23186", "C23162", "C25804", "C25803", "C31850"
C100N, C1U, C10U, C22U = "C14663", "C15849", "C19702", "C45783"

# ESP32-WROOM-32E 핀 (KiCad RF_Module:ESP32-WROOM-32 번호. 39번은 바닥 GND 패드)
ESP_PINS = {"1": GND, "2": V33, "3": ESP_EN, "6": BATADC,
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

    # ===== OLED 모듈 (VCC GND SCK SDA): 1x4 암 소켓 8.5mm. 모듈의 수 핀을 꽂기만 한다 =====
    ("J3", ("Connector_PinSocket_2.54mm", "PinSocket_1x04_P2.54mm_Vertical"), 16.19, 2.0, 90, "PM254-1-04-Z-8.5", "C2897367",
     {"1": V33, "2": GND, "3": SCL, "4": SDA}, True),
    ("R12", R0603, 12.4, 2.0, 0, "4.7k", R4K7, {"1": SDA, "2": V33}, True),
    ("R13", R0603, 12.4, 3.8, 0, "4.7k", R4K7, {"1": SCL, "2": V33}, True),
    ("C7", C0603, 17.4, 4.6, 0, "100nF", C100N, {"1": V33, "2": GND}, True),

    # ===== 건전지 → 역삽입 보호 → 승압 3.3V =====
    # 건전지 커넥터 JST PH 2핀(옆으로 꽂는 SMD). 입구가 아래(+y)의 슬롯을 본다. 1번이 +.
    # 플러그 극성은 홀더 제품마다 다를 수 있다 → 반대여도 Q1이 막아서 안 켜질 뿐 망가지지 않는다
    ("J2", ("Connector_JST", "JST_PH_S2B-PH-SM4-TB_1x02-1MP_P2.00mm_Horizontal"), 31.0, 9.0, 0, "S2B-PH-SM4-TB", "C295747",
     {"1": BATIN, "2": GND}, True),
    # 건전지를 거꾸로 끼우면 게이트가 양전압이 돼서 꺼진다. 바로 끼우면 켜져서 다이오드 손실(0.3V)이 없다
    ("Q1", SOT23, 24.0, 7.6, 0, "AO3401A", "C15127", {"1": GND, "2": VBAT, "3": BATIN}, True),
    # 스위치는 승압 IC의 EN만 움직인다(전류가 스위치를 지나지 않음). 끄면 출력이 입력과 완전히 끊긴다
    ("SW1", ("Button_Switch_SMD", "SW_SPDT_PCM12"), 2.2, 10.0, 270, "PCM12SMTR", "C221841",
     {"1": VBAT, "2": BEN, "3": GND}, True),
    # TPS61023: 입력 0.5~5.5V(시작은 1.8V 이상), 출력 = 0.6V × (1 + R3/R4) = 3.33V
    ("U1", ("Package_TO_SOT_SMD", "SOT-563"), 9.0, 9.8, 0, "TPS61023DRLR", "C919459",
     {"1": FB, "2": BEN, "3": VBAT, "4": GND, "5": BSW, "6": V33}, True),
    ("L1", ("Inductor_SMD", "L_1008_2520Metric"), 9.0, 12.8, 0, "1uH 4.2A", "C275672", {"1": VBAT, "2": BSW}, True),
    ("C1", C0805, 6.0, 12.8, 90, "22uF", C22U, {"1": VBAT, "2": GND}, True),
    ("C2", C0805, 10.75, 7.7, 0, "22uF", C22U, {"1": V33, "2": GND}, True),
    ("C3", C0805, 10.75, 5.6, 0, "22uF", C22U, {"1": V33, "2": GND}, True),
    ("R3", R0603, 6.15, 8.8, 0, "100k", R100K, {"1": V33, "2": FB}, True),
    ("R4", R0603, 6.15, 7.2, 0, "22k", R22K, {"1": GND, "2": FB}, True),

    # ===== 배터리 전압 측정 (VBAT/2 → GPIO34) =====
    ("R10", R0603, 22.6, 27.4, 90, "100k", R100K, {"1": VBAT, "2": BATADC}, True),
    ("R11", R0603, 24.7, 31.0, 0, "100k", R100K, {"1": BATADC, "2": GND}, True),
    ("C6", C0603, 24.7, 32.8, 0, "100nF", C100N, {"1": BATADC, "2": GND}, True),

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
    ("R14", R0603, 15.0, 31.8, 90, "4.7k", R4K7, {"1": TXD0, "2": CH_RX}, True),   # CH340이 꺼져 있을 때 새는 전류 제한
    # DevKitC와 같은 회로: DTR/RTS 조합으로 EN·IO0을 움직여 자동으로 다운로드 모드에 들어간다
    ("Q3", SOT23, 2.6, 30.2, 90, "MMBT3904", "C20526", {"1": Q3B, "2": RTS, "3": ESP_EN}, True),
    ("Q4", SOT23, 2.6, 34.4, 90, "MMBT3904", "C20526", {"1": Q4B, "2": DTR, "3": IO0}, True),
    ("R15", R0603, 14.6, 24.0, 90, "10k", R10K, {"1": DTR, "2": Q3B}, True),
    ("R16", R0603, 14.6, 27.8, 90, "10k", R10K, {"1": RTS, "2": Q4B}, True),
]

BOARD_W = 40.0
BOARD_H = 56.0

# 건전지 플러그가 뒷면에서 앞면으로 지나가는 구멍 (x0, y0, x1, y1). J2 입구 바로 앞.
# JST PH 플러그(PHR-2) 단면 약 6 x 4.5mm가 통과하고, 꽂은 뒤에는 선만 이 구멍을 지난다.
SLOT = (27.6, 15.4, 34.4, 20.6)
