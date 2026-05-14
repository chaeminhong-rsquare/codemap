# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M4 (CLI)** 단계입니다.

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
- `http://127.0.0.1:7878/viewer/?repo=mini` — 트리 + 디테일 패널 (파일 변경 시 자동 갱신)
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 매칭 심볼 검색 + WS 포커스 브로드캐스트
- `ws://127.0.0.1:7878/ws` — 변경 이벤트 `{ type: 'patch'|'focus', ... }`

## CLI

서버가 떠 있는 상태에서 다른 터미널:

```bash
# 데몬 상태
pnpm --filter @codemap/cli exec tsx src/cli.ts status

# 심볼 목록 (fzf로 파이프)
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --kind class
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --repo manage-fe --kind function

# 심볼 점프 — 브라우저 뷰어가 켜져 있으면 자동으로 그 심볼로 점프
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User
pnpm --filter @codemap/cli exec tsx src/cli.ts goto getBldList --json
```

명령:
| Command | What it does |
|---------|-------------|
| `codemap status` | Health + workspace + repo count + uptime |
| `codemap ls [--repo X] [--kind K]` | Tab-separated symbol list (fzf-friendly) |
| `codemap goto <name> [--json]` | Find by substring; prints `repo/file:line`. Single match → 1 line. Multiple → `repo/file:line\tkind\tname` per line. Triggers WS focus broadcast (viewer auto-jumps). |

옵션:
- `--port N` 또는 `CODEMAP_PORT=N` — daemon 포트 override (default 7878)
- `--json` — raw JSON 출력 (status/goto)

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

서버를 띄운 채로 다른 터미널에서:
```bash
pnpm --filter @codemap/viewer dev
```
브라우저: `http://localhost:5173/viewer/`. Vite가 `/api/*`와 `/ws`를 `127.0.0.1:7878`로 프록시합니다(`vite.config.ts`).

## 다음 단계

- M5 MCP server (Claude Code 내부에서 view_symbol/list_refs 호출)
- M6 Cross-repo linker (BE↔FE 엣지)
- M7 배포 (단일 바이너리로 `codemap` 명령 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
