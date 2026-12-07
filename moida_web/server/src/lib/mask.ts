// 화면·응답에 개인정보를 그대로 내보내지 않기 위한 가리기.

/** someone@example.com → so*****@example.com */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user, domain] = email.split('@');
  if (!domain) return '***';
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}
