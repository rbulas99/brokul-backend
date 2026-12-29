# Backend (training) — backend

This repository contains a NestJS + TypeScript backend skeleton using PostgreSQL and Drizzle ORM. It includes authentication (username login), email verification, WebSocket authentication, i18n (pl/en), central error codes, and basic rate-limiting scaffolding.

Run with Docker:

1. Copy `.env.example` to `.env` and set secrets.
2. Start services:

```bash
docker compose up --build
```

API: http://192.168.100.33:3000

## Server deployment

Set `DATABASE_URL` in the server's `.env` to a PostgreSQL address reachable from the API container. If PostgreSQL runs directly on the Docker host, use `host.docker.internal` and allow connections from Docker's network. If PostgreSQL runs in an existing container, use its service name and set `DOCKER_NETWORK` to the shared Docker network when invoking the script.

Run `bash deploy.sh` on the server. It checks the database and applies migrations before replacing the API container, then checks `/health`.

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

## Planned workouts

Run `npm run db:migrate` before using the endpoints. All routes require a bearer token.
The base path is `/planned-workout`. The aliases `/planned-training` and `/planned-workouts` support the same routes.

Create an empty plan with `POST /planned-workout`. The name and all three schedule fields are required.
Use a future start and a later end on the same day in Europe/Warsaw.

```json
{
  "name": "Push",
  "description": "Chest and shoulders",
  "date": "2099-01-15",
  "from": "17:00",
  "to": "18:30"
}
```

Optionally include `participants` as an array of friend UUIDs. The creator counts toward the limit of 10 people.
Choose at most one source when creating a plan.

- `templateId` copies exercises from an accessible template.
- `repeatWorkoutId` copies one participant's exercises from a completed workout. Use `repeatParticipantId` to select the participant.
- `exercises` accepts an ordered array of objects like `{"exerciseId":"11111111-1111-4111-8111-111111111111","setsCount":4}`. Manual counts range from 1 to 50 and default to 3.

The plan stores exercise references and set counts independently of the source. It contains no individual sets.
Only the creator can change the plan or manage participants.

| Method and path relative to the base | Action |
| --- | --- |
| GET / | List ongoing and upcoming plans for the current member, including pending invitations |
| GET /:id | Read the plan and its members |
| PATCH /:id | Edit name, description, date, from or to. Pass null to clear description. Supplying exercises replaces the list and generates new item IDs |
| DELETE /:id | Cancel the plan |
| POST /:id/exercises | Append one exercise object |
| PATCH /:id/exercises/:itemId | Change exerciseId or setsCount using the plan item's id |
| DELETE /:id/exercises/:itemId | Remove the item |
| POST /:id/participants | Invite friends with `{"participants":["22222222-2222-4222-8222-222222222222"]}` |
| DELETE /:id/participants/:userId | Remove an invitation or a confirmed participant |
| PATCH /:id/response | Answer a pending invitation with `{"attending":true}` or `{"attending":false}` |
