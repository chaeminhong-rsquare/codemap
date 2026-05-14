# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M6 (Cross-repo)** 단계입니다.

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

## 서버 실행 + 뷰어 열기 (단일 레포 데모)

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json"
```

브라우저: `http://127.0.0.1:7878/viewer/?repo=mini`

## 서버 실행 + 뷰어 열기 (BE↔FE 데모)

```bash
mkdir -p .codemap
cat > .codemap/pair.json <<EOF
{
  "workspace": "be-fe-pair",
  "port": 7878,
  "repos": [
    { "name": "be", "path": "$(pwd)/fixtures/mini-be-fe-pair/be", "lang": "kotlin" },
    { "name": "fe", "path": "$(pwd)/fixtures/mini-be-fe-pair/fe", "lang": "ts" }
  ]
}
EOF
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/pair.json"
```

브라우저: `http://127.0.0.1:7878/viewer/?repo=fe` (또는 `?repo=be`). FE 파일의 `fetch('/api/pets')` 호출은 BE의 `@GetMapping("/api/pets")`와 연결되어 우측 디테일 패널에 "Cross-repo edges" 섹션으로 표시됩니다.

추가 엔드포인트:
- `http://127.0.0.1:7878/api/cross-repo` — 전체 엣지 JSON
- `http://127.0.0.1:7878/api/cross-repo?repo=fe` — fe 레포가 한쪽에 포함된 엣지만

## CLI / MCP / 기타 엔드포인트

CLI (`status`, `ls`, `goto`)와 Claude Code MCP 등록 (`view_symbol`, `goto_definition`) 사용 방법은 M5 README와 동일. 설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`.

## 다음 단계

- 뷰어 디테일 패널에 파일 변경 diff hunk 표시
- M7 배포 (단일 바이너리)
