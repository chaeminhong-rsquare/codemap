# codemap — 멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP)

> IDE 없이도 멀티 레포 코드 구조·심볼·콜그래프를 탐색할 수 있는 로컬 도구. CLI·MCP·웹뷰어가 단일 daemon을 공유한다.

## 배경

### 문제

- 팀 워크플로우가 Claude Code 중심으로 옮겨가면서 IDE를 거의 띄우지 않는다.
- IDE에서 가장 아쉬운 기능은 "코드 구조·심볼·콜그래프"의 빠른 탐색이다.
- `mcp-rtb-sourcecode`가 심볼 인덱스(find-references / read-definition / list-symbols)를 제공하지만, **시각적 지도**가 없어 멀티 레포 구조(예: manage ↔ manage-fe)를 한눈에 보기 어렵다.

### 목표

1. **로컬 웹 뷰어** — 멀티 레포의 파일/심볼 트리 + 선택 심볼의 references/definition을 한 화면에서 탐색.
2. **CLI 통합** — `codemap goto <symbol>` 같은 명령으로 뷰어를 제어하고 stdout으로도 결과 사용 가능.
3. **MCP 통합** — Claude Code 세션에서 동일 데이터를 도구로 호출 가능하고, 호출 시 뷰어가 자동으로 따라간다.
4. **파일 변경 자동 반영** — 워크스페이스 내 파일 변경 시 인덱스 증분 갱신.

### 비목표 (v1 비포함)

- 의미 분석 기반 cross-repo 엣지 (FE fetch ↔ BE 핸들러 매칭은 v1은 텍스트/regex, v2에서 AST 보강).
- 디스크 영구 인덱스 (재시작 시 재인덱스).
- 멀티 워크스페이스 동시 운영 (daemon 1개 = 워크스페이스 1개).
- 부하 테스트·대규모 모노레포 (10만 파일+) 최적화.
- incoming call hierarchy (v1은 outgoing만).
- TS/Kotlin 외 언어.

## 아키텍처

### 프로젝트 형태

**단독 레포** (`codemap/`). rtb-ai 모노레포에 끼우지 않고 독립 git 저장소로 출발.
패키지 매니저는 pnpm + workspace (단일 레포 안의 멀티 패키지 구성).

```
codemap/
├── packages/
│   ├── server/         # daemon 본체 (Indexer + Watcher + HTTP/WS API)
│   ├── viewer/         # 웹 뷰어 (React + Vite)
│   ├── cli/            # `codemap` 바이너리
│   ├── mcp/            # MCP stdio 서버
│   └── core/           # 공용 타입 + GraphStore + CrossRepoLinker (pure)
├── examples/
│   └── codemap.config.json
├── docs/
│   └── superpowers/specs/
├── pnpm-workspace.yaml
├── package.json
└── tsconfig.base.json
```

서버는 viewer의 빌드 결과(`dist/`)를 `/viewer` 경로에 정적 서빙한다(같은 daemon에서 함께 제공).

### 데이터 소스 (인덱서)

심볼/레퍼런스 인덱싱은 `mcp-rtb-sourcecode`의 tree-sitter 기반 로직을 차용한다.
**라이브러리 접근이 단독 레포에서 어떻게 가능한지**는 다음 두 가지 중에서 구현 단계에 결정:

- **옵션 A (선호):** `mcp-rtb-sourcecode`의 인덱서 코어(`Indexer`, languages, types)를 별도 패키지(`@codemap/indexer-core`)로 분리해 두 프로젝트에서 의존. rtb-ai에 작은 PR로 모듈 export 정비 + npm public 또는 GitHub Packages 게시.
- **옵션 B (fallback):** 단독 레포 안에 인덱싱 로직을 직접 구현(tree-sitter wasm + 언어 grammar). 외부 의존 없음 대신 코드 중복.

구현 시작 시점에 옵션 A의 게시 비용과 B의 중복 비용을 비교해 결정한다. 본 spec은 인터페이스(아래 컴포넌트 표의 `Indexer` 입력/출력)를 동일하게 유지하므로 어느 쪽을 골라도 데이터 흐름은 변하지 않는다.

### 데몬 모델

- 워크스페이스당 데몬 1개. `codemap.config.json` 위치 또는 cwd 기준으로 단일성을 보장.
- PID 파일: `~/.codemap/{workspaceHash}.pid` (workspaceHash = config 절대경로 sha1 12자).
- 포트: 설정의 `port` 또는 기본 `7878` (`127.0.0.1` 한정 바인드).

### 컴포넌트

```
┌──────────────────────────────────────────────────────────┐
│  codemap-server (워크스페이스당 1개)                       │
│  ┌────────────┐   ┌────────────┐   ┌──────────────────┐  │
│  │  Indexer   │←──│  Watcher   │   │ HTTP + WS API    │  │
│  │ (옵션 A/B) │   │ (chokidar) │   │  /api/* /ws      │  │
│  └─────┬──────┘   └────────────┘   └──────────────────┘  │
│        ▼                                   ▲             │
│  ┌──────────────────────┐                  │             │
│  │ In-memory GraphStore │──────────────────┘             │
│  └──────────────────────┘                                │
│  ┌──────────────────┐   ┌──────────────────────────┐     │
│  │ CrossRepoLinker  │   │ Viewer static (/viewer)  │     │
│  └──────────────────┘   └──────────────────────────┘     │
└─────────────────────────▲────────────────────────────────┘
                          │ HTTP/WS (127.0.0.1)
        ┌─────────────────┼──────────────────┐
        ▼                 ▼                  ▼
   ┌──────────┐     ┌──────────┐      ┌─────────────┐
   │Web Viewer│     │   CLI    │      │ MCP Server  │
   └──────────┘     └──────────┘      └─────────────┘
```

| # | 컴포넌트 | 입력 | 출력 | 의존 |
|---|----------|------|------|------|
| 1 | Indexer | Workspace 설정 + 파일 경로 변경 | Symbol/Reference/FileNode 패치 | `@codemap/indexer-core` 또는 내장 tree-sitter |
| 2 | Watcher | repo 루트 목록 | 디바운싱된 change/add/unlink 배치 | chokidar |
| 3 | GraphStore | Indexer 패치 | getTree / getSymbol / getRefs / getCrossRepoEdges | 없음 (in-memory) |
| 4 | HTTP/WS API | GraphStore | REST + WS broadcast | Hono(서버) + ws |
| 5 | Web Viewer | API | 트리 좌 + 디테일 우 UI, URL deep-link | React + Vite + react-arborist |
| 6 | CLI | argv | 서버 호출 후 stdout / WS focus 트리거 | undici |
| 7 | MCP Server | MCP stdin | view_symbol / list_refs / goto_definition 결과 + WS focus side-effect | @modelcontextprotocol/sdk |
| 8 | CrossRepoLinker | TS fetch 호출 + Kotlin `@*Mapping` 어노테이션 | `{ feCall, beEndpoint }` 엣지 | 가벼운 regex/AST 매칭 |

**경계:** GraphStore는 누가 갱신했는지 모른다(Indexer가 push), 누가 읽어가는지도 모른다(API가 pull). CLI/MCP는 daemon 미가동 시 자동 spawn 후 readiness 대기(`/healthz` 200 또는 timeout 5s).

## 설정

### `codemap.config.json` 스키마 (Zod)

```ts
{
  workspace: string,                    // 표시용 이름
  port?: number,                        // default 7878
  repos: [{
    name: string,                       // 예: "manage"
    path: string,                       // 절대 경로 또는 ~/ 시작
    lang: "ts" | "kotlin",
    include?: string[],                 // glob, default ["src/**"]
    exclude?: string[]                  // default ["**/node_modules", "**/build", "**/dist", "**/.git"]
  }],
  crossRepo?: {
    enabled?: boolean,                  // default true
    pairs?: [{ fe: string, be: string }]  // 미지정 시 모든 fe↔be 조합
  }
}
```

설정 오류는 startup fail-fast (exit code 2). `path`는 절대 경로 또는 `~` 시작만 허용하고, normalize 후 워크스페이스 외부면 거부한다.

## 데이터 흐름

### Cold start
```
codemap serve --workspace ./codemap.config.json
  → 설정 로드 + 검증
  → 각 repo Indexer.bootstrap() 병렬 실행
  → GraphStore 채움
  → Watcher 시작 (chokidar, include/exclude 적용)
  → HTTP/WS 리슨 (default :7878)
  → stdout "ready" + 워크스페이스 요약 (repo별 심볼 수, 소요 시간)
```

### 파일 변경 → 푸시
```
chokidar 'change'/'add'/'unlink' 이벤트
  → 200ms 디바운스 + 같은 repo로 묶음
  → Indexer.reindexFiles([...])         // 증분
  → GraphStore.applyPatch(patch)
  → WS broadcast { type: 'patch', repo, changed: { symbols, files } }
  → 뷰어가 영향받는 노드만 부분 리렌더
```

### CLI 호출
```
codemap goto User.findById
  → daemon 살아있나? PID 파일 + GET /healthz
  → 없으면 detached spawn 후 ready 대기 (TTL 5s, 실패 시 exit 4)
  → POST /api/focus { query: "User.findById" }
  → 서버: 후보 N개 반환 + WS broadcast { type: 'focus', candidates }
  → CLI: 후보 1개면 "<repo>/<path>:<line>" stdout / 여러 개면 prompts로 선택
  → --json 옵션이면 raw JSON
```

기본 명령:
- `codemap serve [--workspace PATH] [--port N] [--headless]`
- `codemap goto <symbol>`
- `codemap ls [--repo NAME] [--kind class|function|method]`
- `codemap refs <symbol>`
- `codemap status`

### MCP 툴 호출
```
CC가 view_symbol("User.findById")
  → MCP 서버가 같은 daemon에 GET /api/symbol?q=...
  → 결과를 텍스트로 직렬화 (repo/path:line, refs 개수, 1줄 시그니처)
  → CC에 반환
  → 동시에 WS broadcast { type: 'focus', ... } → 브라우저가 켜져 있으면 자동 점프
```

MCP 툴:
- `view_symbol({ query })` — 위치/시그니처 요약
- `list_refs({ symbolId })` — 호출처 목록 (파일:줄, 최대 50개)
- `goto_definition({ query })` — 정의 위치 + 그 부근 snippet

## 에러 처리

| 분류 | 예시 | 대응 |
|------|------|------|
| 설정 오류 | repo path 없음, lang 미지원, 외부 경로 | startup fail-fast (exit 2) + 사람이 읽을 수 있는 메시지 |
| 부분 인덱싱 실패 | 특정 파일 파싱 실패 | 해당 파일 스킵, `warnings[]` 누적, 그 외 정상 진행 |
| 전면 인덱싱 실패 | repo 전체 인덱싱 불가 | repo를 `degraded`로 마크, 트리에 빨간 뱃지, 재시도 버튼 (`POST /api/repo/:id/reindex`) |
| 워쳐 실패 | macOS fsevents 한계 | 폴링 fallback 5s, stderr 경고 |
| 포트 충돌 | EADDRINUSE | exit code 3 + 'curl localhost:PORT/healthz 확인' 메시지 |
| API 입력 검증 실패 | 잘못된 symbol id | 400 + Zod 에러 메시지 |
| 클라이언트 끊김 | WS 끊김 | 자동 재연결 (지수 백오프, max 30s) |
| CLI daemon spawn 실패 | 환경 문제 | exit code 4 + `codemap serve` 수동 실행 안내 |

신뢰 경계는 API 입력(Zod)과 설정 파일(Zod) 두 곳이다. 그 외 내부 호출은 타입 의존.

## 보안 / 안전 경계

- 서버는 **`127.0.0.1`에만 바인드** (외부 노출 금지, auth 없음).
- `repos[].path`는 절대 경로 또는 `~/` 시작만 허용, normalize 후 워크스페이스 외부 경로면 거부.
- MCP 응답에 파일 내용을 포함할 때는 시그니처/요약만. 전문 dump는 `goto_definition`에서 명시적으로만 (범위는 정의 함수 본문 한정).
- 로그: 파일 경로는 info, 파일 내용은 debug 레벨 한정.
- 파괴적 작업 없음 (read-only 도구).

## 관측

- `GET /healthz` → `{ status: 'ok'|'degraded', uptime, repos: [...] }` (200/503)
- `GET /metrics` → JSON (repo별 심볼 수, 마지막 인덱스 시각, WS 클라이언트 수). Prometheus 포맷은 v2.
- stderr 구조화 로그 (pino, 환경변수 `CODEMAP_LOG_LEVEL` 제어, default `info`).

## 테스트 전략

**프레임워크:** Vitest. 각 패키지에 colocated `*.test.ts`.

| 컴포넌트 | 테스트 종류 | 핵심 케이스 (최소 3개/파일, assertion 필수) |
|----------|-------------|-----|
| Indexer | unit + integration | (1) 정상 인덱스 후 패치 생성 (2) 파싱 실패 파일 스킵 (3) 빈 repo |
| Watcher | unit | (1) 단건 change → 디바운스 후 1회 호출 (2) 200ms 안 N건 → 1회 묶음 (3) unlink → patch.removed 포함 |
| GraphStore | unit (pure) | (1) applyPatch 후 getSymbol (2) 잘못된 patch 거부 (3) 빈 그래프 조회 |
| CrossRepoLinker | unit + fixture | (1) BE↔FE 매칭 (2) endpoint 없음 (3) 충돌 (여러 BE가 같은 path) |
| HTTP/WS API | integration | (1) /api/tree happy (2) 잘못된 id → 400 (3) WS patch broadcast 수신 |
| CLI | e2e | (1) goto 정상 (2) 후보 다수 (3) daemon 미가동 시 spawn |
| MCP Server | integration | (1) view_symbol 정상 (2) 없는 심볼 (3) daemon spawn 실패 시 명확한 에러 |
| Web Viewer | unit (RTL) + Playwright smoke | RTL: 트리 컴포넌트 단위 / Playwright: 로드 → 심볼 클릭 → 디테일 렌더 1개 |

**Fixture:** `fixtures/repos/mini-be/` (Kotlin 1 controller), `fixtures/repos/mini-fe/` (TS fetch 1개) — CrossRepoLinker와 e2e CLI 공용.

**Mock 원칙:** 외부 I/O는 mock. 인덱서(옵션 A의 외부 패키지 또는 옵션 B의 tree-sitter)는 계약 확인용 얇은 integration 1개만 실제 fixture repo로 호출.

**커버리지 가이드:** 순수 로직 (GraphStore/CrossRepoLinker) 95%+, API는 happy + 주요 에러 분기, CLI/MCP는 smoke + 1-2 에러 분기.

## 마일스톤

| 단계 | 산출물 | DoD |
|------|--------|-----|
| M0 | 레포 부트스트랩 | pnpm workspace + packages 스켈레톤 + CI(lint/test) green |
| M1 | server + Indexer + GraphStore 골격 | `codemap serve` 실행되고 fixture workspace에서 `/api/tree` 200 |
| M2 | Watcher 통합 + 증분 인덱스 | 파일 수정 후 WS patch 수신 e2e 통과 |
| M3 | Web Viewer MVP | 트리 + 디테일 렌더 + Playwright smoke |
| M4 | CLI MVP | goto/ls/refs/status + daemon auto-spawn |
| M5 | MCP MVP | 3개 툴 + CC에서 호출 e2e |
| M6 | CrossRepoLinker v1 (텍스트 매칭) | BE/FE 페어 엣지 표시 |
| M7 | README + 설치 안내 | 단독 레포로 npm install/실행 매뉴얼 정리 |

## 미해결 결정 (구현 단계로 미룸)

- **인덱서 옵션 A vs B** — rtb-ai에서 코어 분리 게시 vs 내장 tree-sitter 직접 구현. M1 시작 직전에 결정.
- **HTTP 서버 라이브러리** — Hono 잠정. dist 크기·DX 비교 후 최종 확정.
- **웹 트리 컴포넌트** — react-arborist 잠정. viewer 구현 시작 시 라이선스 재확인.
