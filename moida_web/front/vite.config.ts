import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  plugins: [react()],
  // 네이티브 WebView가 앱 내부 파일(file:// 등)로 로드하므로 상대 경로로 빌드
  base: './',
  // 5173 고정: 사용 중이면 다른 포트(관리자 화면 5174와 겹칠 수 있음)로 넘어가지 않고 실패
  server: { host: true, port: 5173, strictPort: true },
  // 문의·등록 때 서버로 보내는 앱 버전
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
});
