// 설정: 키링 정보·알림·문의·등록 해제 (홈 오른쪽 위 톱니)

import { back, go } from './router';
import { Icon } from './Icon';
import { Group, Page, Row } from './Page';
import { LAST_LINK_KEY, type Services } from './services';

export function SettingsScreen({ s, unread }: { s: Services; unread: number }) {
  const stored = s.session.get();

  const unregister = async () => {
    if (!confirm('이 폰에서 키링 등록을 해제할까요?\n설정은 서버에 남아 있어 다시 등록하면 돌아와요.')) return;
    await s.push.unregister();
    await s.api.logout().catch(() => undefined);
    s.session.clear();
    s.storage.removeItem(LAST_LINK_KEY);
    await s.runtime.disconnect();
    go('/welcome', { replace: true });
  };

  const ico = (name: string) => <span className="fn-icon"><Icon name={name} size={22} /></span>;

  return (
    <Page grouped onBack={back} title="설정">
      <Group title="내 키링">
        <Row icon={ico('key')} title={stored?.name ?? '내 키링'} sub={stored?.email ? `${stored.email}${stored.emailVerified ? '' : ' (인증 전)'}` : '이메일 없음'} />
        {stored && !stored.emailVerified && (
          <Row icon={ico('mail')} title="이메일 인증하기" onClick={() => go('/register/profile?emailOnly=1')} />
        )}
      </Group>
      {s.phoneNotify.available && (
        <Group title="키링">
          <Row icon={ico('message')} title="폰 알림 띄우기" sub="카카오톡·문자 같은 알림을 키링에 보여 줘요" onClick={() => go('/settings/notify')} />
        </Group>
      )}
      <Group title="소식과 도움">
        <Row icon={ico('bell')} title="알림" meta={unread ? `안 읽은 알림 ${unread}개` : undefined} onClick={() => go('/notices')} />
        <Row icon={ico('message')} title="문의하기" onClick={() => go('/inquiry/new')} />
        <Row icon={ico('list')} title="내 문의" onClick={() => go('/inquiry/mine')} />
      </Group>
      <Group>
        <Row icon={ico('logout')} title="이 폰에서 등록 해제" danger onClick={unregister} />
      </Group>
      <p className="note center">MOIDA KEY {s.appVersion}</p>
    </Page>
  );
}
