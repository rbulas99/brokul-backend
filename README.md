# Backend (training) — backend

This repository contains a NestJS + TypeScript backend skeleton using PostgreSQL and Drizzle ORM. It includes authentication (username login), email verification, WebSocket authentication, i18n (pl/en), central error codes, and basic rate-limiting scaffolding.

Run with Docker:

1. Copy `.env.example` to `.env` and set secrets.
2. Start services:

```bash
docker compose up --build
```

API: http://192.168.100.33:3000

Key endpoints:
- `POST /auth/register` — register (username + email + password)
- `POST /auth/verify-email` — verify email via token
- `POST /auth/resend-verification` — resend verification (rate limited)
- `POST /auth/login` — login with username+password
- `POST /auth/refresh` — refresh tokens
- `POST /auth/logout` — logout
- `GET /auth/me` — current user (Authorization: Bearer <accessToken>)
- `GET /health` — health check

WebSocket: Socket.IO with JWT handshake. Example client:

```ts
import { io } from 'socket.io-client';
const socket = io('http://192.168.100.33:3000', { auth: { token: accessToken } });
socket.on('connect', () => console.log('connected'));
socket.emit('ping', null, (res) => console.log('pong', res));
```

See `src/` for implementation details.
