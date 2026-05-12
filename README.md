# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M1 (server skeleton)** 단계입니다.

## 요구사항

- Node 20+
- pnpm 9+ (`corepack enable` 후 사용 권장)

## 설치 / 빌드

```bash
pnpm install
pnpm typecheck
pnpm test
```

## 서버 실행 (fixture 워크스페이스)

```bash
# fixture의 절대경로로 config 생성
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > /tmp/codemap-demo.json

# 서버 실행
pnpm --filter @codemap/server exec tsx src/main.ts --workspace /tmp/codemap-demo.json
```

다른 터미널에서:

```bash
curl http://127.0.0.1:7878/healthz
curl 'http://127.0.0.1:7878/api/tree?repo=mini'
```

## 다음 단계

다음 plan들이 추가될 예정:

- M2 Watcher + 증분 인덱스
- M3 Web Viewer
- M4 CLI
- M5 MCP server
- M6 Cross-repo linker
- M7 배포/문서

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
