// MOIDA KEY 로고 (B안: 글자 그대로 O.D, 점이 아래쪽 마침표). 원본 도형: docs/brand/od-logo.svg
// 옆에 "MOIDA KEY" 글자를 같이 쓰므로 장식용(aria-hidden)이다.
const O = "M5.5 50a21.5 21.5 0 1 0 43 0a21.5 21.5 0 1 0 -43 0Z M14.5 50a12.5 12.5 0 1 0 25 0a12.5 12.5 0 1 0 -25 0Z";
const D = "M61 28.5H75a21.5 21.5 0 0 1 0 43H61Z M70 37.5V62.5H75a12.5 12.5 0 0 0 0 -25Z";

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect width="100" height="100" rx="22" fill="#EEF0FB" />
      <g transform="translate(14.3 15) scale(0.7)">
        <path fill="#3A44B4" fillRule="evenodd" d={O} />
        <path fill="#3A44B4" fillRule="evenodd" d={D} />
        <circle cx="54.8" cy="66.5" r="5" fill="#4F57D6" />
      </g>
    </svg>
  );
}
