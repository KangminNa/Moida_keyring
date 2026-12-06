# 운영용 웹 이미지: nginx 하나가
#  - :8080 앱 API 앞단 (공개)
#  - :8081 관리자 화면 + /admin API 앞단 (비공개, 호스트 127.0.0.1에만 연결)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY front/package.json front/
COPY admin/package.json admin/
RUN npm ci --workspace @moida/admin --include=dev
COPY admin admin
# 관리자 화면과 관리자 API를 같은 주소(nginx)로 제공 → API 주소는 비워 둔다(같은 출처)
ENV VITE_API_URL=""
RUN npm run build -w @moida/admin

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/admin/dist /usr/share/nginx/admin
EXPOSE 8080 8081
