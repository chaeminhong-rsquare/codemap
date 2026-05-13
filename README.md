# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M3 (Web Viewer)** 단계입니다.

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

브라우저에서:
- `http://127.0.0.1:7878/viewer/` — 트리 + 디테일 패널
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON

## 뷰어 개발 모드 (Vite dev server)

서버를 띄운 채로 다른 터미널에서:
```bash
pnpm --filter @codemap/viewer dev
```

브라우저: `http://localhost:5173/viewer/`. Vite가 `/api/*`를 `127.0.0.1:7878`로 프록시합니다.

## 다음 단계

- M2 Watcher + 증분 인덱스
- M4 CLI (`codemap` 바이너리)
- M5 MCP server
- M6 Cross-repo linker
- M7 배포/문서

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
