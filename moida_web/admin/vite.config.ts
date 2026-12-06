import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 관리자 콘솔: http://localhost:5174 (앱 front는 5173). 이 컴퓨터에서만 열린다.
// 운영 배포 때도 같은 헤더(다른 사이트에 끼워 넣기 금지·검색 제외)를 웹 서버에서 붙인다.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    host: '127.0.0.1',
    headers: { 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' },
  },
});
