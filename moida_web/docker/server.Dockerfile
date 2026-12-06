# 운영용 API 서버 이미지. 빌드 위치(context)는 moida_web 폴더.
FROM node:22-alpine

WORKDIR /app

# workspace 구성 파일 먼저 (의존성 레이어 캐시)
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY front/package.json front/
COPY admin/package.json admin/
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
