// MOIDA KEY 로고 (B안: 글자 그대로 O.D, 점이 아래쪽 마침표). 원본 도형: docs/brand/od-logo.svg
// 옆에 "MOIDA KEY" 글자를 같이 쓰므로 장식용(aria-hidden)이다.
const O = 'M14.2 50a17.15 17.15 0 1 0 34.3 0a17.15 17.15 0 1 0 -34.3 0Z M20.25 50a11.1 11.1 0 1 0 22.2 0a11.1 11.1 0 1 0 -22.2 0Z';
const D = 'M59.75 34.35A1.5 1.5 0 0 1 61.25 32.85H68.65A17.15 17.15 0 0 1 68.65 67.15H61.25A1.5 1.5 0 0 1 59.75 65.65Z M65.8 38.9V61.1H68.65A11.1 11.1 0 0 0 68.65 38.9Z';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect width="100" height="100" rx="25" fill="#EEF0FC" />
      <path fill="#3A45B8" fillRule="evenodd" d={O} />
      <path fill="#3A45B8" fillRule="evenodd" d={D} />
      <circle cx="53.15" cy="61" r="3.95" fill="#4F5BD5" />
    </svg>
  );
}
