FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:24-alpine AS production

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY scripts/migrate.js ./scripts/migrate.js
COPY migrations ./migrations
COPY public ./public
RUN mkdir -p uploads/avatars && chown -R node:node uploads

USER node

EXPOSE 3000

CMD ["node", "dist/src/main.js"]
