# codemap 설치 & 설정

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 데몬을 띄우고 브라우저로 코드/변경사항을 본다.

## 1. 요구사항

- Node 20+ (`node -v`)
- pnpm 10+ — `corepack enable` 후 사용 권장 (repo는 `pnpm@10.32.1` 고정)

## 2. 설치 & 빌드

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm --filter @codemap/viewer build   # 데몬이 정적으로 서빙하는 dist 생성 (필수)
```

> 뷰어 코드를 바꾸면 `pnpm --filter @codemap/viewer build`를 다시 돌려야 데몬에 반영된다.

## 3. 데몬 실행

데몬은 **tsx로 실행**한다. (`@codemap/core`가 `src/index.ts`를 export 해서 컴파일된 `node dist/main.js` 단독 실행은 `ERR_MODULE_NOT_FOUND`가 난다 — M7 배포에서 정리 예정.)

`tsx`는 `@codemap/server`의 devDependency다. 두 가지 실행법:

```bash
# A. 워크스페이스 필터
pnpm --filter @codemap/server exec tsx src/main.ts --port 7878

# B. 바이너리 직접 (스크립트/훅에서 쓰는 방식)
cd packages/server && node_modules/.bin/tsx src/main.ts --port 7878
```

기본 포트 7878. `--port N` 또는 환경변수 `CODEMAP_PORT`로 변경.

### 3-1. Path 모드 (config 없이 — 권장)

`--workspace` 없이 띄우면 빈 데몬으로 부팅(`"mode":"path-only"`)하고, 절대경로를 쿼리로 넘기면 즉시 인덱싱한다.

```bash
pnpm --filter @codemap/server exec tsx src/main.ts --port 7878
```

브라우저:

```
# 단일 레포 (모노레포 루트 OK — 모든 packages/*/src 잡힘)
http://127.0.0.1:7878/viewer/?path=/ABS/PATH/to/project

# 여러 레포 (BE↔FE cross-repo edges)
http://127.0.0.1:7878/viewer/?path=/ABS/be&path=/ABS/fe
```

- 경로는 **절대경로**만 (`~` 확장 안 함).
- 디렉토리에 root `.gitignore`가 있으면 자동 적용 (nested `.gitignore`는 v1 미지원).
- 같은 경로 재요청은 멱등 — 재인덱싱 안 함.

### 3-2. Config 모드 (고정 레포 묶음)

```bash
mkdir -p .codemap
cat > .codemap/my.json <<EOF
{
  "workspace": "my-workspace",
  "port": 7878,
  "repos": [
    { "name": "be", "path": "/ABS/PATH/be", "lang": "kotlin" },
    { "name": "fe", "path": "/ABS/PATH/fe", "lang": "ts" }
  ]
}
EOF
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/my.json"
```

브라우저: `http://127.0.0.1:7878/viewer/?repo=fe`

## 4. Claude Code 세션 시작 시 자동 기동 (SessionStart 훅)

Claude Code 세션을 시작하면 데몬을 자동으로 띄우고, 그 세션의 프로젝트 디렉토리를 path 모드로 연다.

### 4-1. 스크립트

`scripts/session-start.sh`가 이미 들어 있다. 동작:

- 데몬이 7878에 떠 있으면 → viewer URL만 출력
- 안 떠 있으면 → 백그라운드로 기동하고 그때만 브라우저 탭을 한 번 연다 (resume/clear마다 탭이 늘지 않음)
- 프로젝트 경로 = `$CLAUDE_PROJECT_DIR` → 없으면 `$PWD`
- 로그: `<codemap>/.codemap/daemon.log`

> **중요:** 스크립트 상단 `CODEMAP_ROOT`가 이 repo의 절대경로로 하드코딩돼 있다. repo를 옮기면 그 값을 수정한다. 포트는 `CODEMAP_PORT` 환경변수로 덮어쓸 수 있다.

```bash
# 동작 확인 (데몬 떠 있으면 URL만 나옴)
bash /ABS/PATH/codemap/scripts/session-start.sh
```

### 4-2. 글로벌 훅 등록

`~/.claude/settings.json`의 `hooks.SessionStart`에 스크립트를 등록한다. 기존 훅(예: `PreToolUse`)을 보존하며 머지해야 하므로 아래 스니펫을 쓴다 (백업도 같이 만든다):

```bash
cp ~/.claude/settings.json ~/.claude/settings.json.bak
python3 - <<'EOF'
import json
p = f"{__import__('os').path.expanduser('~')}/.claude/settings.json"
with open(p) as f:
    d = json.load(f)
cmd = "bash /ABS/PATH/codemap/scripts/session-start.sh"   # ← 절대경로로 수정
ss = d.setdefault("hooks", {}).setdefault("SessionStart", [])
if not any(h.get("command") == cmd for e in ss for h in e.get("hooks", [])):
    ss.append({"hooks": [{"type": "command", "command": cmd}]})
with open(p, "w") as f:
    json.dump(d, f, indent=2, ensure_ascii=False)
    f.write("\n")
print("SessionStart 등록 완료")
EOF
```

등록 후 새 Claude Code 세션을 열면 세션 컨텍스트에 `codemap: viewer at http://...` 한 줄이 들어오고, 데몬이 꺼져 있었으면 브라우저가 자동으로 열린다.

해제: `~/.claude/settings.json`에서 해당 `SessionStart` 항목을 지우거나 `~/.claude/settings.json.bak`으로 되돌린다.

## 5. 엔드포인트

`?repo=NAME` 또는 `?path=/ABS` 둘 중 하나 사용 (cross-repo는 `?path=a&path=b` 다중 가능).

- `/viewer/?path=/ABS` — 뷰어 (`&file=src/x.ts&line=42` 딥링크 지원)
- `/healthz` — 상태 + attach된 repo 목록
- `/api/tree?path=/ABS` — 파일/심볼 ID 트리
- `/api/symbols?path=/ABS` — 심볼 상세
- `/api/source?id=ID` — 정의 코드 슬라이스
- `/api/cross-repo?path=a&path=b` — BE↔FE 엣지
- `POST /api/focus` `{"query":"..."}` — 검색 + focus broadcast
- `ws://127.0.0.1:7878/ws` — `{type:'patch',patch,diffs}` / `{type:'focus',candidates}` 스트림

## 6. 뷰어 사용

- 좌측 트리: 심볼 클릭 → 우측 디테일. 최근 변경 파일은 amber dot + 자동 펼침/스크롤.
- 우측: 메타 + cross-repo edges(클릭 시 점프) + Latest changes diff(신택스 하이라이트).
- 상단 history: ‹ › 로 이전/다음 변경, ● live 로 실시간 복귀. 이력은 브라우저 localStorage에 repo별 영속(최근 12개 repo 유지).

## 7. 알려진 한계 (v1)

- 데몬 실행에 tsx 필요 (단독 `node` 실행 불가 — M7에서 정리).
- root `.gitignore`만 적용, nested 미지원.
- ephemeral repo는 데몬 생명주기 동안 유지 (유휴 evict 없음).
- repo 언어 감지는 dominant 1개 (한 repo에 TS+Kotlin 혼재 시 한쪽만).
- 두 세션이 거의 동시에 훅을 돌리면 데몬 이중 기동 시도 → 두 번째는 포트 충돌로 죽음(무해, 로그만 지저분).

설계 문서: `docs/superpowers/specs/2026-05-12-codemap-design.md`
