import { useState } from 'react';
import { findDefinition } from '../core/functions/catalog';
import type { InstalledFunction, SettingDef } from '../core/functions/types';
import type { Bitmap } from '../core/display/bitmap';
import { renderWidget } from '../core/display/render';
import { withDefaults, type KeyRuntime } from '../core/runtime';
import { OledScreen } from './OledScreen';
import { raster } from './raster';

interface Props {
  runtime: KeyRuntime;
  functionId: string;
  existing?: InstalledFunction;
  onDone: () => void;
}

/** 정의서의 settings로 설정 화면을 자동으로 만든다. */
export function SetupScreen({ runtime, functionId, existing, onDone }: Props) {
  const def = findDefinition(functionId)!;
  const [values, setValues] = useState<Record<string, string>>(() => withDefaults(def, existing?.settings ?? {}));
  const [preview, setPreview] = useState<{ bitmap?: Bitmap; error?: string; loading?: boolean }>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }));

  const runPreview = async () => {
    setPreview({ loading: true });
    const r = await runtime.preview(functionId, values);
    if (!r.widget) {
      setPreview({ error: r.error });
      return;
    }
    const nowMs = Date.now();
    const bitmap = renderWidget(raster, r.widget, {
      now: Math.floor(nowMs / 1000),
      nowMs,
      tzOffsetMin: -new Date().getTimezoneOffset(),
      page: 0,
      pages: 1,
      connected: true,
    });
    setPreview({ bitmap });
  };

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      if (existing) await runtime.update(existing.instanceId, values);
      else await runtime.install(functionId, values);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    if (!confirm(`${def.name}을(를) 삭제할까요? 키링에서도 사라집니다.`)) return;
    await runtime.remove(existing.instanceId);
    onDone();
  };

  return (
    <main className="screen">
      <header className="topbar">
        <button className="back" onClick={onDone} aria-label="뒤로">‹</button>
        <h1>{def.name}</h1>
      </header>
      <p className="muted">{def.description}</p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {def.settings.length === 0 && <p className="muted">설정할 항목이 없습니다.</p>}
        {def.settings.map((s) => (
          <Field key={s.key} def={s} value={values[s.key] ?? ''} onChange={(v) => set(s.key, v)} />
        ))}

        <div className="preview-box">
          <div className="section-head">
            <h2>미리보기</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={runPreview} disabled={preview.loading}>
              {preview.loading ? '불러오는 중…' : '키링 화면 보기'}
            </button>
          </div>
          {preview.bitmap && <OledScreen bitmap={preview.bitmap} scale={2} />}
          {preview.error && <p className="is-error">불러오지 못했습니다: {preview.error}</p>}
          {!preview.bitmap && !preview.error && <p className="muted">설정을 입력한 뒤 눌러 보세요.</p>}
        </div>

        {error && <p className="is-error">{error}</p>}
        <button type="submit" className="btn btn-primary btn-block" disabled={saving}>
          {saving ? '저장 중…' : existing ? '저장' : '키링에 추가'}
        </button>
        {existing && (
          <button type="button" className="btn btn-danger btn-block" onClick={remove}>
            삭제
          </button>
        )}
      </form>
    </main>
  );
}

function Field({ def, value, onChange }: { def: SettingDef; value: string; onChange: (v: string) => void }) {
  const id = `f-${def.key}`;
  return (
    <div className="field">
      <label htmlFor={id}>
        {def.label}
        {def.required && <span className="req"> *</span>}
      </label>
      {def.type === 'select' ? (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {def.options?.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : def.type === 'url' ? 'url' : 'text'}
          value={value}
          placeholder={def.placeholder}
          required={def.required}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {def.help && <small className="muted">{def.help}</small>}
    </div>
  );
}
