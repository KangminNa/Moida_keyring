// base64 (브라우저·Node 공통). 키링 메시지를 JSON·브릿지로 나를 때 쓴다.

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

/** URL·파일 이름에 써도 되는 base64 (+/ → -_, = 없음) */
export const toBase64Url = (b: Uint8Array) => toBase64(b).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);
