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
| GET /today | Get zero or one accepted plan for today in Warsaw |
| GET /busy-friends?date=2099-01-15 | Get friend IDs unavailable for invitations on that date |
| GET /:id | Read the plan and its members |
| PATCH /:id | Edit name, description, date, from or to. Pass null to clear description. Supplying exercises replaces the list and generates new item IDs |
| DELETE /:id | Cancel the plan |
| POST /:id/exercises | Append one exercise object |
| PATCH /:id/exercises/:itemId | Change exerciseId or setsCount using the plan item's id |
| DELETE /:id/exercises/:itemId | Remove the item |
| POST /:id/participants | Invite friends with `{"participants":["22222222-2222-4222-8222-222222222222"]}` |
| DELETE /:id/participants/:userId | Remove an invitation or a confirmed participant |
| PATCH /:id/response | Answer a pending invitation with `{"attending":true}` or `{"attending":false}` |

A member can hold one accepted plan per Warsaw calendar day. Creating a plan reserves that day for its creator.
Accepting or creating a plan declines any competing invitations for the same day. Invitations and rescheduling
return HTTP 409 with `PLAN_DAY_BUSY` if a participant already has an accepted plan for that day.
Expired plans disappear at their end time and are deleted on startup and every minute.
Migration 0025 resolves legacy conflicts in favor of a hosted plan, then the earliest start time.

The first dashboard slot prioritizes today's accepted plan. Any confirmed member can start it with
`POST /workouts` and `{"plannedWorkoutId":"<uuid>"}`. The optional name overrides the plan name.
If supplied, `participants` must match the other confirmed members. Start copies exercises and blank sets
for the confirmed group and deletes the plan in one transaction.

## Notifications

Authenticated users can fetch their inbox with `GET /notifications?page=1&limit=30` (items and hasMore)
and fetch the badge with `GET /notifications/unread`. Send `PATCH /notifications/read` with
`{"ids":["<uuid>"]}` to mark up to 100 of the caller's notifications as read. Repeated reads are safe.
The response contains the remaining unread count. Plan links are only returned while the viewer has access.
