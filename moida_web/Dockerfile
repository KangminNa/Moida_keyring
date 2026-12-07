# MOIDA 운영 이미지 (빌드 위치: moida_web 폴더)
#   docker build --target server -t moida-server .   # API 서버 (앱 API :8787, 관리자 API :8788)
#   docker build --target web    -t moida-web .      # nginx: 앱 화면(WebView)·앱 API :8080 + 관리자 화면·API :8081
# 보통은 docker compose up -d --build 로 둘 다 빌드·실행한다 (docker-compose.yml)

# ---- 공통: workspace 구성 파일 (의존성 레이어 캐시) ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY front/package.json front/
COPY admin/package.json admin/

# ---- API 서버 ----
FROM deps AS server
# server·shared만 설치. tsx(실행)·drizzle-kit(마이그레이션)이 필요해 개발 의존성도 포함
RUN npm ci --workspace @moida/server --workspace @moida/shared --include=dev && npm cache clean --force
COPY shared shared
COPY server server
WORKDIR /app/server
ENV NODE_ENV=production
USER node
EXPOSE 8787 8788
# 시작할 때마다 마이그레이션 적용 → 서버 실행 (exec: SIGTERM이 node로 바로 가도록)
CMD ["sh", "-c", "npx drizzle-kit migrate && exec npx tsx src/index.ts"]

# ---- 관리자 화면 빌드 ----
FROM deps AS admin-build
RUN npm ci --workspace @moida/admin --include=dev
COPY admin admin
# 관리자 화면과 관리자 API를 같은 주소(nginx)로 제공 → API 주소는 비워 둔다(같은 출처)
ENV VITE_API_URL=""
RUN npm run build -w @moida/admin

# ---- 앱 화면(WebView) 빌드 ----
FROM deps AS front-build
RUN npm ci --workspace @moida/front --workspace @moida/shared --include=dev
COPY shared shared
COPY front front
# 화면과 앱 API를 같은 도메인(nginx :8080)으로 제공 → API 주소는 비워 둔다(같은 출처)
ENV VITE_API_URL=""
RUN npm run build -w @moida/front

# ---- nginx (마지막 단계라 --target 없이 빌드하면 이것) ----
FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=front-build /app/front/dist /usr/share/nginx/app
COPY --from=admin-build /app/admin/dist /usr/share/nginx/admin
EXPOSE 8080 8081
