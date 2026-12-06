// 메일 발송 — 운영 중인 SMTP 서버 사용 (docs/APP_DESIGN.md §3-1).
// SMTP 설정은 관리자 콘솔(mail.smtp + SMTP_PASS)에서 관리. 개발은 MAIL_TRANSPORT=console로 로그 출력.

import { createTransport } from 'nodemailer';
import type { DB } from '../db/client';
import { emailLogs } from '../db/schema';
import type { ConfigReader } from '../settings/configs';
import type { SecretReader } from '../settings/secrets';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  template: string;          // email_logs에 남길 종류 (verify_code, inquiry_reply, test ...)
  keyringId?: string | null;
}

export interface SendResult {
  ok: boolean;
  error?: string;
}

export class Mailer {
  constructor(
    private readonly db: DB | null,
    private readonly configs: ConfigReader,
    private readonly secrets: SecretReader,
    private readonly transport: 'smtp' | 'console',
  ) {}

  async send(m: MailMessage): Promise<SendResult> {
    const retries = (await this.configs.get('mail.smtp')).retries;   // 관리자 설정
    let error: string | undefined;
    let attempts = 0;
    for (attempts = 1; attempts <= retries; attempts++) {
      try {
        await this.deliver(m);
        error = undefined;
        break;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        if (attempts < retries) await new Promise((r) => setTimeout(r, 500 * attempts));
      }
    }
    await this.log(m, error ? 'failed' : 'sent', error, Math.min(attempts, retries));
    return error ? { ok: false, error } : { ok: true };
  }

  private async deliver(m: MailMessage) {
    const smtp = await this.configs.get('mail.smtp');
    if (this.transport === 'console') {
      console.log(
        `\n[mail:console] to=${m.to} subject=${m.subject}${m.replyTo ? ` replyTo=${m.replyTo}` : ''}\n${m.text}\n`,
      );
      return;
    }
    if (!smtp.host || !smtp.from) throw new Error('SMTP 설정이 비어 있습니다 (관리자 콘솔 > 환경설정 > 메일)');
    const pass = await this.secrets.get('SMTP_PASS');
    const t = createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass } : undefined,
    });
    await t.sendMail({ from: smtp.from, to: m.to, subject: m.subject, text: m.text, replyTo: m.replyTo });
  }

  private async log(m: MailMessage, status: 'sent' | 'failed', error: string | undefined, attempts: number) {
    if (!this.db) return;
    try {
      await this.db.insert(emailLogs).values({
        to: m.to,
        template: m.template,
        subject: m.subject,
        keyringId: m.keyringId ?? null,
        status,
        error: error ?? null,
        attempts,
      });
    } catch (err) {
      console.error('email log failed', err);
    }
  }
}
