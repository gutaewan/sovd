# Architecture

## 1. 목적

이 시스템은 클라이언트의 HTTP 요청이 진단 backend까지 전달되고 결과가 SOVD 스타일
응답으로 돌아오는 흐름을 검증하는 PoC다. 기본 구성은 ODX/OTX 메타데이터를 명시적으로
binding하고 runtime overlay를 결합한 결정적 simulator를 실제 차량 대신 사용한다.

ISO 17978 적합성 평가는 명시적으로 범위에서 제외한다. 현재 HTTP 경로는 임시 `sovd-poc`
프로파일이고, 입력 importer는 `odx-otx-import-v1` 메타데이터 부분집합이다. 실제
지원 범위는 `spec/coverage.yaml`과 `spec/odx-otx-import-profile.md`가 정의한다.
적합성 제외와 별개로 ISO 17978-2:2026은 기능 참조, ISO 17978-3:2026은 API 형식 참조로
유지한다. 현재 실행 계약은 공식 ISO 계약이 아니라 프로젝트 소유 OpenAPI다.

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
    ├── ODX/OTX Import Adapter (기본)
    │       │ normalized project
    │       ▼
    │   Simulator Backend
    ├── Scenario Backend       (선택)
    ├── UDS/DoIP Backend       (후속)
    └── Native HPC Backend     (후속)

Startup diagnostic inputs
    ├── ODX 2.2 metadata subset ──► entity/service/DOP/DTC definitions
    ├── OTX procedure metadata  ──► operation procedure identity
    ├── explicit YAML bindings  ──► internal resource IDs
    └── YAML runtime overlay    ──► values/waveforms/fault rules/results

Simulator UI
    │ same-origin control API · cursor event polling · model workbench
    └── Simulator Control      (표준 API와 분리)
            │
            ├── Signal engine + 500 ms sampling
            ├── History ring buffers
            └── Fault rules + event journal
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
- clock 기반 linear/sine signal 생성과 500 ms 표본화
- `timestamp`, `quality`, `sequence`가 있는 data sample 생성
- resource별 최근 240개 sample ring buffer 유지
- 측정값 임계치와 fault 활성화·해제 사이의 규칙 실행
- cursor 기반 subscription filter와 event journal 관리
- process-local mutation 처리

각 테스트는 새 simulator instance를 사용해 상태 누수를 막는다.

### `src/backends/odx-otx`

- 실제 ODX 2.2 어휘의 제한된 metadata subset을 fail-closed 방식으로 import
- `BASE-VARIANT`, scalar `DATA-OBJECT-PROP`, unit, DTC, message와
  `DIAG-SERVICE` reference graph 검증
- OTX namespace의 PUBLIC/입력 0개/빈 flow procedure metadata import
- ODX/OTX XML ID와 내부 component/data/fault/operation ID의 명시적 binding
- service semantic과 DOP의 request/positive-response 위치 교차 검증
- runtime value type, entity/resource 집합과 operation 집합 검증
- source SHA-256을 보존한 normalized diagnostic project 생성
- normalized project를 기존 `SimulatorBackend` 시나리오로 변환
- configured ODX/OTX 원문 조회, outline, candidate와 전체 project 검증
- SHA-256 optimistic concurrency와 atomic file replacement를 적용한 저장

이 모듈은 공식 ODX XSD validator, coded-message codec 또는 OTX interpreter가 아니다.
OTX executable flow는 허용하지 않으며 procedure의 duration/result는 runtime overlay가
제공한다. XML/YAML은 크기 제한, regular-file 및 symlink 정책, DTD/entity 차단, XML
depth/node 제한과 unknown-key 거부를 적용한다.

### `src/platform`

- 환경 설정
- 개발 bearer token 인증
- clock와 ID 생성기
- Fastify 구조화 로그 설정

시간과 실행 ID를 core에서 직접 생성하지 않고 주입하므로 operation test가 실제
sleep에 의존하지 않는다.

### `src/simulator-ui`와 `public/simulator`

- `/simulator`에서 buildless HTML/CSS/JavaScript 콘솔 제공
- `/simulator/api/*`에서 simulator 전용 상태 조회와 mutation 제공
- token은 browser `sessionStorage`에만 저장
- behavior 변경, fault 주입, data override와 reset 지원
- 측정 이력의 실시간 차트와 sample metadata 표시
- data sample 및 fault 전이를 subscription event로 관찰
- operation 시작은 control API가 아니라 기존 진단 API 재사용
- modal workbench에서 ODX/OTX raw XML, 구조 outline과 검증 결과 제공
- 검증되지 않은 draft 저장 차단, dirty draft 보호와 재시작 필요 상태 표시

Control API는 simulator가 기본 backend일 때만 등록한다. custom 또는 실제 차량 backend를
주입하면 control route는 존재하지 않는다. 정적 UI는 열리지만 control API 연결 실패를
명시적으로 표시한다.

### `src/main.ts`와 `src/server.ts`

`main.ts`는 process lifecycle과 graceful shutdown을 담당한다. `server.ts`는 설정,
backend, API와 platform 구현을 연결하는 composition root다. 기본
`BACKEND_MODE=odx-otx`는 네 입력을 검증해 import-backed simulator를 만들고,
`BACKEND_MODE=scenario`는 기존 단일 YAML 시나리오를 사용한다. 테스트는
`buildServer()`와 Fastify `inject()`를 사용해 실제 port를 열지 않는다.

## 4. 의존성 규칙

```text
api ─────────► core ◄──────── backends
 │                              │
 └──────────► platform ◄────────┘

main/server ─► 모든 구체 구현 조립
```

- `core`는 `api`, `backends`, `platform`을 import하지 않는다.
- `backends`는 `core`의 port를 구현한다.
- `odx-otx` importer는 `simulator`의 실행 모델을 재사용하되 API 계층에는 의존하지 않는다.
- `api`는 `core` port와 service만 호출한다.
- 구체 backend 선택은 `server.ts`에서 수행한다.

## 5. 기능·형식 계약과 지원 범위

기능 참조, 실행 형식 계약과 적합성 평가는 서로 다른 층으로 관리한다.

- 기능 층: `ISO 17978-2:2026`을 유스케이스 분해의 참조로 사용하되 현재 상태는
  부분 구현(`partial-provisional`)이다.
- 형식 층: `ISO 17978-3:2026`을 API 설계 참조로 사용하고 프로젝트 OpenAPI와 Fastify
  runtime JSON schema로 현재 HTTP/JSON 요청·응답을 고정한다.
- 적합성 층: 공식 ISO 계약 전체를 설치·대조하거나 적합성 판정을 수행하지 않는다.

ISO 계약 원본과 프로젝트 계약, 애플리케이션 코드는 분리한다.

- `spec/source.lock.yaml`: 기준 표준, 출처와 체크섬 자리
- `spec/odx-source.lock.yaml`, `spec/otx-source.lock.yaml`: ODX/OTX 출처 및 검증 상태
- `spec/local/`: 허가된 로컬 원본, Git 제외
- `spec/functional-profile.yaml`: 기능 영역, 형식 규칙과 증거의 추적성
- `spec/coverage.yaml`: 동작별 `simulated`, `deferred`, `excluded`
- `spec/sovd-poc.openapi.yaml`: 현재 public PoC surface의 기계 판독 가능한 프로젝트 계약

온라인 capability 응답은 coverage의 `simulated` 항목만 광고한다. 계약 테스트는
coverage, OpenAPI operation ID와 Fastify route가 양방향으로 일치하는지 확인하고 대표
실제 응답을 프로젝트 schema로 검증한다. 공식 ISO OpenAPI가 설치되지 않았으므로 이
검증은 `sovd-poc` 형식 안정성을 보장할 뿐 ISO wire-format 적합성을 판정하지 않는다.

`timestamp`·`quality`·`sequence` 표본 메타데이터와 simulator history/cursor subscription은
명시적인 프로젝트 확장이다. configuration과 표준 trigger/subscription은 보류하고,
software update, bulk data, logging/scripts는 현재 profile에서 제외한다. server discovery와
offline capability description은 아직 구현하지 않았다.

`/simulator/api/*`와 `/simulator`는 실험 도구이므로 coverage와 SOVD capability에서
의도적으로 제외한다.

## 6. 런타임 흐름

### 시작 단계

```text
ODX XML ──┐
OTX XML ──┼─► safe parse + subset validation ─► cross-reference binding
bindings ─┤                                      │
runtime ──┘                                      ▼
                                  normalized diagnostic project
                                                │
                                                ▼
                                      SimulatorBackend
```

모든 입력은 시작 단계에서 함께 검증된다. unknown element/key, broken reference, service
semantic 불일치, runtime type/집합 불일치가 있으면 서버는 일부만 조용히 로드하지 않고
시작을 실패한다. `/readyz`는 import profile, `metadata-subset` validation level과 ODX/OTX
version 및 SHA-256을 공개하지만 이는 checker 결과나 attestation이 아니다.

### 진단 문서 편집 단계

```text
configured ODX/OTX source
  → raw source + catalog outline
  → candidate metadata-subset validation
  → current companion document + binding + runtime project validation
  → expected SHA-256 recheck
  → previous-source .bak + same-directory temporary file + fsync + atomic rename
  → saved, runtimeApplied=false, requiresRestart=true
```

워크벤치는 config가 지정한 ODX/OTX 두 파일만 접근하며 HTTP request로 path를 받지 않는다.
문서 자체가 유효해도 binding/runtime 호환성을 깨뜨리면 저장을 거부한다. 실행 중 backend는
immutable startup snapshot을 계속 사용하므로 저장 후 명시적 재시작이 필요하다.

### 요청 단계

```text
HTTP request
  → request ID 생성
  → 인증 및 Fastify schema 검증
  → core port/service 호출
  → import-backed simulator 또는 scenario simulator 상태 조회/변경
  → HTTP 응답 또는 표준화된 오류로 매핑
  → 상태 변경 감사 로그 기록
```

`/healthz`와 `/readyz`는 운영 상태 endpoint이므로 capability에 포함하지 않고 인증도
적용하지 않는다.

## 7. 연속 측정과 event 모델

물리량이 연속적으로 변하는 것과 HTTP가 무한 byte stream을 제공하는 것은 구분한다.
Simulator는 주입된 clock을 기준으로 500 ms 간격의 디지털 표본을 생성한다.

```text
injected clock
      │ elapsed 500 ms steps
      ▼
linear / sine signal generator
      │
      ├── latest DataResource(value, timestamp, quality, sequence)
      ├── per-resource history ring buffer (240 samples)
      ├── data.sample event journal
      └── threshold rule ──► fault.activated / fault.cleared
```

별도 worker나 실제 timer를 사용하지 않는다. state, data, history 또는 subscription event를
읽을 때 마지막 sample 시각부터 현재 clock까지 결정적으로 advance한다. 따라서 실제
서버에서는 UI의 event polling이 시간 진행을 관찰하게 하고, 테스트에서는 `FakeClock`을
advance하여 sleep 없이 같은 결과를 재현한다.

Simulator subscription은 filter와 생성 시점 cursor를 가진 process-local 객체다. 클라이언트는
마지막 cursor 이후 event를 조회하고 응답 cursor를 다음 요청에 사용한다. bearer header를
유지하기 위한 짧은 polling 방식이며 SSE/WebSocket이나 공식 ISO trigger/subscription
transport 적합성을 의미하지 않는다. 이 경로는 `/simulator/api/*`에만 존재한다.

## 8. Operation 실행 모델

초기 구현은 별도 worker나 message broker를 사용하지 않는다. 실행 상태와 완료 예정
시간은 simulator process 안에서 관리한다.

```text
running ── elapsed duration ──► succeeded
   └──── backend failure ─────► failed      (확장 지점)
```

실행 시작은 `202 Accepted`와 `Location` header를 반환한다. 상태 조회 시 주입된 clock을
기준으로 완료 여부를 계산한다. 서버 재시작 시 실행 상태는 유지되지 않는다.

## 9. 오류 모델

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

## 10. 시나리오

기본 모드에서는 `diagnostics/project.yaml`과 `diagnostics/runtime/demo.yaml`이 ODX/OTX
정의에 연결할 ID와 실행 상태를 제공한다. 기존 scenario 모드에서는
`scenarios/schema.json`이 시나리오 형식을 문서화하고 loader가 시작 시 구조와 값을
검증한다.

- `demo.yaml`: 정상 component와 대표 fault/data/operation
- `ecu-offline.yaml`: component offline 오류
- `operation-timeout.yaml`: operation timeout 오류

두 모드의 기본 demo는 CPU load, SOC, pack voltage와 cell voltage delta를 자동
변화시키고 cell voltage delta 임계치로 `P0C01`을 활성화·해제한다. ODX/OTX 모드에서
정적 이름·unit·writable 여부·DTC는 imported definition과 binding에서, 파형·임계치와
초기 상태는 runtime overlay에서 온다.

## 11. 관측성과 보안 최소선

- Fastify JSON 구조 로그와 request ID
- fault 삭제, data 쓰기, operation 시작 로그
- `/healthz`, `/readyz`와 graceful shutdown
- 저장소에 secret을 커밋하지 않음
- 기본 보호 route에 개발 bearer token 적용
- 인증 비활성화는 `AUTH_MODE=off`로 명시적으로 선택
- non-loopback bind에서는 인증 비활성화와 기본 개발 token 사용을 시작 단계에서 거부
- 문서 API는 bearer 인증과 `Cache-Control: no-store` 적용
- editor source path 비노출, regular-file/symlink/size 검증과 backup/atomic save

현재 bearer token은 로컬 PoC용이다. 외부 OIDC/OAuth 서버, scope 기반 인가,
metrics와 distributed tracing은 후속 범위다.

정적 UI는 token 없이 제공하지만 control/diagnostic API는 bearer 인증을 요구한다.
Control API는 cookie를 사용하지 않고 CORS도 열지 않는다. 정적 자산에는 CSP,
`X-Content-Type-Options: nosniff`와 `Cache-Control: no-store`를 적용한다.

## 12. 테스트 전략

1. Backend contract: 상태 변경과 operation lifecycle 검증
2. HTTP contract: coverage, 프로젝트 OpenAPI와 등록 route의 양방향 일치 및 실제 응답 검증
3. E2E: Fastify와 simulator를 함께 사용한 대표 흐름
4. Negative E2E: 인증, offline과 timeout 오류 매핑 검증
5. Simulator control: UI mutation과 진단 API가 같은 backend 상태를 공유하는지 검증
6. Live simulation: FakeClock 기반 waveform, sample metadata, history와 fault rule 검증
7. Subscription: filter, cursor, fault 활성화·해제 event와 삭제 lifecycle 검증
8. Static UI: HTML/CSS/JS content type과 보안 header 검증
9. ODX/OTX import: positive fixture, XML 안전 제한, unsupported executable OTX,
   cross-reference, semantic과 runtime type 검증
10. Document workspace: outline/source 보존, 문서·project validation, invalid-save 무변경,
    optimistic conflict, symlink/path 비노출과 scenario/custom route 미등록 검증
11. Functional/formal traceability: 부분 기능, 프로젝트 확장, 보류·제외 영역과 증거 연결 검증

## 13. 확장 경로

실제 차량 연결이 필요해지면 `src/backends/uds-doip`를 추가한다. 정식 ODX 지원이
필요하면 권한이 확인된 공식 XSD, layer/variant resolution과 coded-message codec을
별도 adapter로 추가한다. OTX 실행이 필요하면 현재 metadata importer와 분리된,
allowlist 및 자원 제한이 있는 interpreter가 필요하다. 새 backend는 기존 backend
contract test를 통과해야 한다. 데이터베이스, worker, 외부 인증 서버 또는 배포
디렉터리는 구체적인 필요가 생길 때 도입한다.

