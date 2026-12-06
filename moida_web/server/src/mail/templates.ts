// 메일 문구는 관리자 콘솔(환경설정 > 메일 문구, 설정 키 mail.templates)에서 바꾼다.
// 본문의 {{이름}}을 값으로 바꾼다. 없는 이름은 빈 문자열.

import type { ConfigReader, ConfigValue } from '../settings/configs';

export type TemplateName = keyof ConfigValue<'mail.templates'>;

export function renderText(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (vars[k] === undefined ? '' : String(vars[k])));
}

export async function renderMail(configs: ConfigReader, name: TemplateName, vars: Record<string, string | number>) {
  const t = (await configs.get('mail.templates'))[name];
  return { subject: renderText(t.subject, vars).replace(/\s+/g, ' ').trim(), text: renderText(t.text, vars) };
}
