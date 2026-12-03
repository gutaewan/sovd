# Architecture

## 1. 목적

이 시스템은 클라이언트의 HTTP 요청이 진단 backend까지 전달되고 결과가 SOVD 스타일
응답으로 돌아오는 흐름을 검증하는 PoC다. 초기 구현은 실제 차량 대신 결정적인
simulator를 사용한다.

이 문서는 ISO 17978 적합성을 주장하지 않는다. 현재 경로는 임시 `sovd-poc`
프로파일이며 실제 지원 범위는 `spec/coverage.yaml`이 정의한다.

## 2. 시스템 컨텍스트

```text
Diagnostic Client
    │ HTTP / JSON / development bearer token
    ▼
API Adapter
    │ 입력 검증 · 오류 변환 · 감사 로그
    ▼
Core Ports and Services
    │ entity · fault · data · operation
    ▼
Diagnostic Backend
    ├── Simulator Backend      (현재)
    ├── UDS/DoIP Backend       (후속)
    └── Native HPC Backend     (후속)
```

## 3. 모듈 책임

### `src/api`

- HTTP route와 parameter/body 검증
- 개발 인증 hook 적용
- 내부 오류를 일관된 HTTP 오류 응답으로 변환
- `coverage.yaml`에서 capability 응답 생성
- 상태 변경 요청의 감사 로그

차량 상태나 operation 상태 전이 규칙은 구현하지 않는다.

### `src/core`

- HTTP와 차량 protocol에 독립적인 타입과 port
- backend 오류 어휘
- operation API가 사용하는 얇은 application service

Backend 경계는 작은 interface를 조합한다.

```text
EntityCatalog
FaultAccess
DataAccess
OperationControl

DiagnosticBackend =
  EntityCatalog
  & FaultAccess
  & DataAccess
  & OperationControl
```

### `src/backends/simulator`

- YAML 시나리오 로딩과 구조 검증
- 가상 component, fault, data와 operation 상태 관리
- offline과 timeout 재현
- process-local mutation 처리

각 테스트는 새 simulator instance를 사용해 상태 누수를 막는다.

### `src/platform`

- 환경 설정
- 개발 bearer token 인증
- clock와 ID 생성기
- Fastify 구조화 로그 설정

시간과 실행 ID를 core에서 직접 생성하지 않고 주입하므로 operation test가 실제
sleep에 의존하지 않는다.

### `src/main.ts`와 `src/server.ts`

`main.ts`는 process lifecycle과 graceful shutdown을 담당한다. `server.ts`는 설정,
backend, API와 platform 구현을 연결하는 composition root다. 테스트는 `buildServer()`와
Fastify `inject()`를 사용해 실제 port를 열지 않는다.

## 4. 의존성 규칙

```text
api ─────────► core ◄──────── backends
 │                              │
 └──────────► platform ◄────────┘

main/server ─► 모든 구체 구현 조립
```

- `core`는 `api`, `backends`, `platform`을 import하지 않는다.
- `backends`는 `core`의 port를 구현한다.
- `api`는 `core` port와 service만 호출한다.
- 구체 backend 선택은 `server.ts`에서 수행한다.

## 5. 계약과 지원 범위

ISO 계약 원본과 애플리케이션 코드를 분리한다.

- `spec/source.lock.yaml`: 기준 표준, 출처와 체크섬 자리
- `spec/local/`: 허가된 로컬 원본, Git 제외
- `spec/coverage.yaml`: 동작별 `simulated`, `deferred`, `excluded`

온라인 capability 응답은 coverage의 `simulated` 항목만 광고한다. 계약 테스트는
광고된 method/path마다 Fastify route가 실제 등록되었는지 확인한다. 허가된 공식
OpenAPI가 준비되면 이 검사를 공식 schema 기반 요청·응답 검증으로 확장한다.

## 6. 런타임 흐름

```text
HTTP request
  → request ID 생성
  → 인증 및 Fastify schema 검증
  → core port/service 호출
  → simulator 상태 조회 또는 변경
  → HTTP 응답 또는 표준화된 오류로 매핑
  → 상태 변경 감사 로그 기록
```

`/healthz`와 `/readyz`는 운영 상태 endpoint이므로 capability에 포함하지 않고 인증도
적용하지 않는다.

## 7. Operation 실행 모델

초기 구현은 별도 worker나 message broker를 사용하지 않는다. 실행 상태와 완료 예정
시간은 simulator process 안에서 관리한다.

```text
running ── elapsed duration ──► succeeded
   └──── backend failure ─────► failed      (확장 지점)
```

실행 시작은 `202 Accepted`와 `Location` header를 반환한다. 상태 조회 시 주입된 clock을
기준으로 완료 여부를 계산한다. 서버 재시작 시 실행 상태는 유지되지 않는다.

## 8. 오류 모델

Backend 오류는 API 계층에서 다음 HTTP status로 변환한다.

| Backend code | HTTP |
|---|---:|
| `invalid_argument` | 400 |
| `not_found` | 404 |
| `conflict` | 409 |
| `not_supported` | 501 |
| `offline` | 503 |
| `timeout` | 504 |

오류 응답에는 안정적인 code, 사용자용 message와 request ID를 넣고 내부 stack trace는
노출하지 않는다.

## 9. 시나리오

`scenarios/schema.json`이 시나리오 형식을 문서화하고 loader가 시작 시 필요한 구조와
값을 검증한다.

- `demo.yaml`: 정상 component와 대표 fault/data/operation
- `ecu-offline.yaml`: component offline 오류
- `operation-timeout.yaml`: operation timeout 오류

## 10. 관측성과 보안 최소선

- Fastify JSON 구조 로그와 request ID
- fault 삭제, data 쓰기, operation 시작 로그
- `/healthz`, `/readyz`와 graceful shutdown
- 저장소에 secret을 커밋하지 않음
- 기본 보호 route에 개발 bearer token 적용
- 인증 비활성화는 `AUTH_MODE=off`로 명시적으로 선택
- non-loopback bind에서는 인증 비활성화와 기본 개발 token 사용을 시작 단계에서 거부

현재 bearer token은 로컬 PoC용이다. 외부 OIDC/OAuth 서버, scope 기반 인가,
metrics와 distributed tracing은 후속 범위다.

## 11. 테스트 전략

1. Backend contract: 상태 변경과 operation lifecycle 검증
2. HTTP contract: coverage와 등록 route 일치 검증
3. E2E: Fastify와 simulator를 함께 사용한 대표 흐름
4. Negative E2E: 인증, offline과 timeout 오류 매핑 검증

## 12. 확장 경로

실제 차량 연결이 필요해지면 `src/backends/uds-doip`를 추가한다. 새 backend는 기존
backend contract test를 통과해야 한다. 데이터베이스, worker, 외부 인증 서버 또는
배포 디렉터리는 구체적인 필요가 생길 때 도입한다.

