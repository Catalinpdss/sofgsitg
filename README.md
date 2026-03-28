# Backend (Node.js)

## Endpoints
- `GET /health`
- `POST /auth/login` body: `{ "username": "...", "password": "..." }`
- `POST /chat` header: `Authorization: Bearer <jwt>` body: `{ "text": "..." }`

## Env variables
См. `.env.example`.

## Запуск
```bash
npm install
cp .env.example .env
npm start
```
