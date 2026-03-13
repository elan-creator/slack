# Workspace

## Overview

모인게이지 CS(고객 성공) 팀을 위한 CS 대응 도우미 앱. AI가 고객 문의를 해석·분석하고, 공식 문서와 Slack 히스토리에서 참조 자료를 찾아주며, 답변 초안을 생성하는 풀스택 웹 앱.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **Frontend**: React + Vite (artifacts/cs-helper)
- **API framework**: Express 5 (artifacts/api-server)
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **AI**: OpenAI (via Replit AI Integrations, gpt-5.2)
- **Slack**: @slack/web-api via Replit Slack Connector

## Structure

```text
artifacts-monorepo/
├── artifacts/
│   ├── cs-helper/          # React + Vite 프론트엔드 (previewPath: /)
│   └── api-server/         # Express API 서버 (previewPath: /api)
├── lib/
│   ├── api-spec/           # OpenAPI spec + Orval codegen
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/
└── ...
```

## Key Features

1. **CS 문의 관리**: 고객 문의 등록, 조회, 상태 관리 (접수대기/처리중/완료)
2. **AI 답변 생성**: gpt-5.2를 활용한 SSE 스트리밍 답변 자동 생성
3. **Slack 히스토리 탐색**: Slack 채널 메시지 검색으로 유사 사례 참조
4. **히스토리**: 날짜별 CS 대응 기록 조회

## DB Schema

- `inquiries` table: CS 문의 (customerName, customerEmail, title, content, status, aiAnswer, slackReferences)

## API Routes

- `GET /api/cs/inquiries` — 문의 목록
- `POST /api/cs/inquiries` — 새 문의 등록
- `GET /api/cs/inquiries/:id` — 문의 상세
- `PATCH /api/cs/inquiries/:id` — 상태/답변 업데이트
- `POST /api/cs/inquiries/:id/generate-answer` — AI 답변 생성 (SSE)
- `GET /api/slack/channels` — Slack 채널 목록
- `POST /api/slack/search` — Slack 메시지 검색

## Environment Variables

- `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`
- `AI_INTEGRATIONS_OPENAI_BASE_URL`, `AI_INTEGRATIONS_OPENAI_API_KEY`
- `REPLIT_CONNECTORS_HOSTNAME`, `REPL_IDENTITY` (for Slack)
