# SOVD PoC

ISO 17978 계열의 Service-Oriented Vehicle Diagnostics 개념을 실험하기 위한
TypeScript/Fastify 서버다. 기본 실행 경로는 ODX 2.2 어휘로 작성된 진단 메타데이터와
OTX 절차 메타데이터를 명시적 binding 및 YAML runtime overlay와 합쳐 시뮬레이터로
구동한다.

> ISO 17978 적합성 평가와 인증은 이 저장소의 범위에서 명시적으로 제외한다.
> 현재 제공하는 HTTP 경로는 임시 `sovd-poc` 프로파일이고, ODX/OTX 입력은
> `odx-otx-import-v1` 메타데이터 부분집합이다. 실제 지원 범위는
> [`spec/coverage.yaml`](spec/coverage.yaml)과
> [`spec/odx-otx-import-profile.md`](spec/odx-otx-import-profile.md)를 기준으로 한다.

## 기능·형식 기준선

적합성 평가를 하지 않는 것과 기능·형식 기준을 없애는 것은 구분한다.

- **기능 참조**: ISO 17978-2:2026의 기술 독립적 SOVD 유스케이스를 기능 분해의
  기준으로 사용한다.
- **형식 참조**: ISO 17978-3:2026을 API 설계의 참조 기준으로 사용한다. 현재 구현의
  기계 판독 가능한 계약은 프로젝트 소유의
  [`spec/sovd-poc.openapi.yaml`](spec/sovd-poc.openapi.yaml)이며, Fastify runtime schema와
  계약 테스트로 요청·응답·오류 형식을 고정한다.
- **적합성**: 공식 ISO OpenAPI 원본은 저장소에 설치되어 있지 않고 적합성·동등성·상호
  운용성 판정도 수행하지 않는다. 따라서 `sovd-poc` 계약을 공식 ISO wire format으로
  해석하면 안 된다.

구현한 부분 기능, 프로젝트 확장, 보류·제외 항목의 추적 기준은
[`spec/functional-profile.yaml`](spec/functional-profile.yaml)에 있다.

## 목표

- SOVD 스타일 HTTP 요청·응답 경계 검증
- component, fault, data, operation 흐름 시연
- 시간에 따라 변하는 측정값, 이력과 fault 인과관계 시연
- ODX 정적 진단 정의와 runtime 상태의 분리 검증
- OTX procedure 식별자와 SOVD operation의 명시적 연결 검증
- configured ODX/OTX XML의 구조 보기, 편집과 안전한 부분집합 검증
- 정상·offline·timeout 차량 상태의 반복 가능한 재현
- 실제 차량 adapter와 분리된 애플리케이션 구조 검증

## 요구 사항

- Node.js 24.12 이상, 25 미만
- npm

Node 24의 기본 TypeScript type stripping을 사용하므로 개발 실행에 별도 TS runner가
필요하지 않다. `npm run typecheck`와 빌드에는 TypeScript compiler를 사용한다.

## 빠른 시작

```bash
npm install
npm run dev
```

다른 터미널에서 상태와 component 목록을 확인한다.

```bash
curl http://127.0.0.1:3000/healthz
curl -H 'Authorization: Bearer dev-token' \
  http://127.0.0.1:3000/components
```

브라우저에서는 다음 로컬 콘솔을 연다.

```text
http://127.0.0.1:3000/simulator
```

기본 token은 `dev-token`이다. UI는 token을 URL이나 장기 저장소에 넣지 않고 현재
브라우저 tab의 `sessionStorage`에만 보관한다.

프로덕션 형태의 빌드 결과를 실행하려면 다음 명령을 사용한다.

```bash
npm run build
npm start
```

더 긴 수동 흐름은 [`examples/demo.http`](examples/demo.http)에 있다.

## 주요 명령

| 명령 | 설명 |
|---|---|
| `npm run dev` | 기본 ODX/OTX import-backed 개발 서버 실행 |
| `npm run typecheck` | TypeScript 정적 검사 |
| `npm test` | Node 내장 test runner로 테스트 실행 |
| `npm run build` | 실행 가능한 JavaScript를 `dist/`에 생성 |
| `npm start` | 빌드된 서버 실행 |
| `npm run check` | 타입 검사, 테스트와 빌드를 순서대로 실행 |

## 현재 HTTP 흐름

운영용 상태 endpoint는 인증하지 않는다.

- `GET /healthz`
- `GET /readyz`

나머지 endpoint는 기본적으로 `Authorization: Bearer dev-token`을 요구한다.

- `GET /capabilities`
- `GET /components`, `GET /components/:componentId`
- fault 목록·상세·삭제
- data resource 목록·상세·쓰기
- operation 목록·실행 시작·실행 상태 조회

data resource 응답은 현재 `value`와 함께 `timestamp`, `quality`, `sequence`를 제공한다.
이는 연속 물리량을 디지털 표본으로 표현하기 위한 PoC 메타데이터다.

실험 제어면은 표준 API와 분리된 `/simulator/api/*` 아래에 있다. UI에서 다음 작업을
수행할 수 있다.

- component를 online, offline, timeout 상태로 전환
- fault 주입과 강제 제거
- read-only sensor를 포함한 data 값 override
- 실시간 측정값 차트와 최대 240개 표본의 process-local 이력 조회
- cursor 기반 simulator event subscription으로 표본과 fault 전이 관찰
- 기존 진단 API를 통한 operation 시작과 실행 상태 관찰
- ODX/OTX 구조 outline, 원문 XML 편집, 문서·project 검증과 안전한 저장
- 전체 simulator 상태를 YAML 원본으로 reset

이 경로들은 simulator 전용 PoC API이며 ISO 17978 적합성 평가 대상이 아니다.

## ODX/OTX 워크벤치

연결 후 상단의 `ODX / OTX` 버튼을 누르면 configured source만 다루는 워크벤치가 열린다.

- ODX: `BASE-VARIANT`별 DOP, diagnostic service와 DTC 구조 표시
- OTX: document/package와 procedure 구조 표시
- 원문 XML 편집과 실시간 구조 outline
- XML/metadata 문서 검증과 기존 binding/runtime project 호환성 검증을 분리 표시
- 검증한 draft만 저장 가능
- `expectedSha256` optimistic concurrency로 외부 변경 덮어쓰기 방지
- 같은 디렉터리의 `.bak` 이전 버전과 atomic rename을 이용한 복구 가능한 저장

검증 수준은 항상 `metadata-subset`이며 `officialXsdValidated: false`를 함께 반환한다.
저장해도 실행 중 backend는 교체하지 않는다. 응답의 `runtimeApplied: false`와
`requiresRestart: true`를 확인하고 서버를 재시작해야 새 정의가 runtime에 반영된다.

보호 API는 다음과 같다.

- `GET /simulator/api/diagnostic-documents`
- `GET /simulator/api/diagnostic-documents/:kind`
- `POST /simulator/api/diagnostic-documents/:kind/validate`
- `PUT /simulator/api/diagnostic-documents/:kind`

## 설정

환경 변수는 [`.env.example`](.env.example)을 기준으로 한다. 필요하면 같은 내용을
`.env`에 복사하면 `dev`와 `start` 명령이 자동으로 읽는다.

| 변수 | 기본값 | 설명 |
|---|---|---|
| `HOST` | `127.0.0.1` | 수신 주소 |
| `PORT` | `3000` | HTTP 포트 |
| `BACKEND_MODE` | `odx-otx` | `odx-otx` 또는 기존 `scenario` backend |
| `ODX_PATH` | `diagnostics/fixtures/demo.odx-metadata.xml` | ODX 2.2 메타데이터 부분집합 문서 |
| `OTX_PATH` | `diagnostics/fixtures/demo.otx-metadata.xml` | OTX procedure 메타데이터 문서 |
| `DIAGNOSTIC_BINDINGS_PATH` | `diagnostics/project.yaml` | ODX/OTX ID와 내부 resource의 명시적 binding |
| `RUNTIME_OVERLAY_PATH` | `diagnostics/runtime/demo.yaml` | 값, 파형, fault rule과 operation 결과 |
| `SCENARIO_PATH` | `scenarios/demo.yaml` | `BACKEND_MODE=scenario`일 때 로드할 시나리오 |
| `COVERAGE_PATH` | `spec/coverage.yaml` | capability 기준 파일 |
| `LOG_LEVEL` | `info` | Fastify JSON 로그 수준 |
| `AUTH_MODE` | `dev` | `dev` 또는 명시적인 로컬용 `off` |
| `SOVD_DEV_TOKEN` | `dev-token` | 개발 bearer token |

`AUTH_MODE=off`는 로컬 실험에서만 사용한다. 현재 인증은 프로덕션 OAuth/OIDC 구현이
아니며 외부에 노출해서는 안 된다. 서버는 loopback이 아닌 주소에 bind할 때
`AUTH_MODE=off` 또는 기본 `dev-token` 사용을 거부한다. 외부 bind가 꼭 필요하면 별도의
`SOVD_DEV_TOKEN`을 명시해야 한다.

## 저장소 구조

```text
spec/                 표준 출처 잠금과 PoC 지원 범위
diagnostics/          ODX/OTX demo 입력, binding과 runtime overlay
src/api/              HTTP routing, 인증 적용과 오류 응답
src/core/             전송·프로토콜 독립 port와 operation service
src/backends/         진단 backend 구현
src/platform/         설정, clock, ID, 인증과 logging
src/simulator-ui/     정적 UI와 simulator 전용 control API
public/simulator/     buildless HTML, CSS와 JavaScript
scenarios/            재현 가능한 가상 차량 상태
test/                 계약, backend 공통 계약, E2E 테스트
examples/             수동 확인용 요청
docs/                 아키텍처와 결정 기록
```

자세한 경계와 의존성 규칙은
[`docs/architecture.md`](docs/architecture.md)를 참고한다.

## 진단 모델 입력 취급

SOVD 개념의 참고 baseline은 유지하지만 ISO 17978 적합성 평가는 수행하지 않는다.
이 구현이 직접 읽고 검증하는 범위는 ODX/OTX import profile이 정의한다.

- 표준 출처와 체크섬: [`spec/source.lock.yaml`](spec/source.lock.yaml)
- 기능·형식 추적성: [`spec/functional-profile.yaml`](spec/functional-profile.yaml)
- 현재 HTTP/JSON 계약: [`spec/sovd-poc.openapi.yaml`](spec/sovd-poc.openapi.yaml)
- ODX/OTX 출처 상태: [`spec/odx-source.lock.yaml`](spec/odx-source.lock.yaml),
  [`spec/otx-source.lock.yaml`](spec/otx-source.lock.yaml)
- PoC 지원 범위: [`spec/coverage.yaml`](spec/coverage.yaml)
- 사용자가 적법하게 취득한 로컬 계약: `spec/local/`

ISO 원본은 이용 조건을 확인하기 전에는 저장소에 커밋하지 않는다. 자세한 배경은
[`ADR-0001`](docs/adr/0001-standard-baseline.md)에 기록했다.

- [ISO 17978-2:2026](https://www.iso.org/standard/86586.html)
- [ISO 17978-3:2026](https://www.iso.org/standard/86587.html)
- [ASAM MCD-2 D (ODX)](https://www.asam.net/standards/detail/mcd-2-d/)
- [ISO 13209-2:2022 (OTX Core)](https://www.iso.org/standard/76976.html)
- [ISO 이용 조건](https://www.iso.org/terms-conditions-licence-agreement.html)

## 시뮬레이터

기본 `odx-otx` backend는 HPC 1개와 ECU 2개의 정적 진단 정의를 ODX fixture에서,
`RunSelfTest` procedure 식별자를 OTX fixture에서 가져온다. 내부 resource ID는
`diagnostics/project.yaml`로만 연결하며 이름 기반 자동 mapping을 하지 않는다. 현재값,
파형, 활성 fault, fault rule과 operation 결과는 `diagnostics/runtime/demo.yaml`이 담당한다.
서버를 재시작하면 이 입력들로 초기화된다.

현재 OTX importer는 PUBLIC, 입력 0개, 빈 flow인 procedure의 **메타데이터만** 읽는다.
OTX control flow를 실행하거나 SOVD extension action을 해석하지 않으며, 실행 가능한
flow가 들어오면 시작 단계에서 거부한다. ODX importer도 공식 XSD validator나 coded
message codec이 아니라 아래 문서에 기록한 fail-closed 부분집합이다.

기존 단일 YAML 시나리오 backend는 비교 및 오류 실험용으로 선택할 수 있다.

```bash
BACKEND_MODE=scenario SCENARIO_PATH=scenarios/ecu-offline.yaml npm run dev
BACKEND_MODE=scenario SCENARIO_PATH=scenarios/operation-timeout.yaml npm run dev
```

시뮬레이터 우선 결정은
[`ADR-0002`](docs/adr/0002-simulator-first.md)에 설명한다.

Control API는 기존 bearer 인증과 same-origin 정책을 사용하며 `/capabilities`나
`spec/coverage.yaml`에 광고하지 않는다. 따라서 실험용 제어 기능이 SOVD 표준 API로
오인되지 않는다.

기본 시나리오의 numeric resource는 주입된 clock을 기준으로 500 ms마다 표본을 만든다.
CPU load와 pack voltage는 sine waveform, state of charge는 linear waveform으로 변한다.
각 표본에는 단조 증가하는 sequence, ISO timestamp와 quality가 붙고 최근 240개를
ring buffer에 보관한다. `cell-voltage-delta`가 설정된 임계치를 넘으면 `P0C01` fault가
자동 활성화되고 정상 범위로 돌아오면 자동 해제된다.

다음 경로는 이 동작을 관찰하기 위한 **simulator 전용 확장**이다.

- `GET /simulator/api/components/:componentId/data/:resourceId/history`
- `POST /simulator/api/subscriptions`
- `GET /simulator/api/subscriptions/:subscriptionId/events`
- `DELETE /simulator/api/subscriptions/:subscriptionId`

subscription은 bearer 인증을 유지하기 위해 cursor 이후의 event를 짧게 polling하는
방식이다. ISO 17978의 trigger/subscription 계약과 transport 적합성을 주장하지 않는다.

## 현재 보류·제외 범위

- 일반 ODX/PDX import, 공식 ODX XSD 검증과 coded-message codec
- OTX interpreter, PTX와 OTX SOVD extension 실행
- 실제 UDS/DoIP 통신
- configuration API(보류), software update와 bulk data
- logging과 scripts
- 공식 ISO trigger/subscription 경로와 transport 적합성
- 영속 데이터베이스와 별도 worker
- 프로덕션 OAuth/OIDC 서버
- ISO 17978 적합성 평가와 인증

