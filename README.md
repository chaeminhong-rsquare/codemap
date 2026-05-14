# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M5 (MCP)** 단계입니다.

## 요구사항

- Node 20+
- pnpm 9+ (`corepack enable` 후 사용 권장)

## 설치 / 빌드

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm --filter @codemap/viewer build
```

## 서버 실행 + 뷰어 열기

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json"
```

브라우저:
- `http://127.0.0.1:7878/viewer/?repo=mini` — 트리 + 디테일 패널 (파일 변경 시 자동 갱신, MCP/CLI focus 시 자동 점프)
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 매칭 심볼 검색 + WS focus broadcast
- `http://127.0.0.1:7878/api/source?id=ID` — 해당 심볼의 정의 라인 범위 소스 슬라이스
- `ws://127.0.0.1:7878/ws` — `{ type: 'patch'|'focus', ... }` 스트림

## CLI

```bash
pnpm --filter @codemap/cli exec tsx src/cli.ts status
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --kind class
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User
```

## MCP (Claude Code)

서버가 떠 있는 상태에서 Claude Code의 `.mcp.json`에 다음을 추가:

```json
{
  "mcpServers": {
    "codemap": {
      "command": "pnpm",
      "args": [
        "--filter", "@codemap/mcp",
        "exec", "tsx", "src/main.ts"
      ],
      "cwd": "/absolute/path/to/codemap"
    }
  }
}
```

(또는 빌드 후 `node packages/mcp/dist/main.js`)

Claude Code를 재시작하면 `codemap` MCP 서버가 다음 도구를 노출합니다:

| Tool | Args | 동작 |
|------|------|------|
| `view_symbol` | `{ query: string }` | 부분 매칭 심볼 N개 (최대 10) 위치 반환 + 뷰어 focus broadcast |
| `goto_definition` | `{ query: string }` | 최상위 매칭 심볼의 정의 소스 코드 반환 + 뷰어 focus broadcast |

`--port N` 또는 `CODEMAP_PORT=N`으로 데몬 포트 override (default 7878).

## 다른 레포 가리키기

```bash
cat > .codemap/<workspace>.json <<EOF
{
  "workspace": "<name>",
  "port": 7878,
  "repos": [
    { "name": "<repo>", "path": "/abs/path/to/repo", "lang": "ts" }
  ]
}
EOF

pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/<workspace>.json"
# 브라우저: http://127.0.0.1:7878/viewer/?repo=<repo>
```

## 뷰어 개발 모드 (Vite dev server)

```bash
pnpm --filter @codemap/viewer dev
# http://localhost:5173/viewer/  (Vite가 /api 와 /ws를 7878로 프록시)
```

## 다음 단계

- 뷰어 디테일 패널에 파일 변경 diff hunk 표시
- M6 Cross-repo linker (BE↔FE 엣지)
- M7 배포 (단일 바이너리로 `codemap`/`codemap-mcp` 명령 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
