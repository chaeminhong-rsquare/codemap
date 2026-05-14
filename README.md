# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **diff display** 단계까지 완료.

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

심볼 클릭 → 우측 디테일 패널에 메타데이터 + (선택 심볼 파일에 cross-repo 엣지 있으면) Cross-repo edges + (해당 파일에 최근 수정 있으면) Latest changes (git-style diff hunks).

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

브라우저: `http://127.0.0.1:7878/viewer/?repo=fe`

## Diff display 동작 (간단 데모)

1. 위 단일 레포 데모를 띄움 + 브라우저 `?repo=mini` 열고 트리에서 `User` 클래스 선택.
2. 다른 터미널에서 `echo '// trigger change' >> fixtures/mini-ts/src/user.ts` 실행.
3. 1초 안에 우측 패널 하단에 "Latest changes" 섹션이 등장하고 추가된 라인이 초록색으로 보임.
4. 정리: `sed -i '' -e '/^\/\/ trigger change$/d' fixtures/mini-ts/src/user.ts`

## 엔드포인트

- `http://127.0.0.1:7878/viewer/?repo=NAME` — 뷰어
- `http://127.0.0.1:7878/healthz` — 상태
- `http://127.0.0.1:7878/api/tree?repo=NAME` — 파일/심볼 ID
- `http://127.0.0.1:7878/api/symbols?repo=NAME` — 심볼 상세
- `http://127.0.0.1:7878/api/source?id=ID` — 정의 슬라이스
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 검색 + focus broadcast
- `http://127.0.0.1:7878/api/cross-repo[?repo=NAME]` — BE↔FE 엣지
- `ws://127.0.0.1:7878/ws` — `{ type:'patch', patch, diffs }` / `{ type:'focus', candidates }` 스트림

## CLI / MCP

CLI(`status`/`ls`/`goto`), Claude Code MCP(`view_symbol`/`goto_definition`) 사용법은 이전 단계 README와 동일.

## 다음 단계

- M7 배포 (단일 바이너리로 `codemap` / `codemap-mcp` 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
