/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** 앱 API 서버 주소 (기본 http://localhost:8787) */
  readonly VITE_API_URL?: string;
}
