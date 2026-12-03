# SOVD PoC

ISO 17978 계열의 Service-Oriented Vehicle Diagnostics 개념을 실험하기 위한
시뮬레이터 우선 TypeScript/Fastify 서버다.

> 이 저장소는 학습·검증용 PoC이며 ISO 17978 적합성 또는 인증을 주장하지 않는다.
> 현재 제공하는 경로는 임시 `sovd-poc` 프로파일이며 실제 지원 범위는
> [`spec/coverage.yaml`](spec/coverage.yaml)을 기준으로 한다.

## 목표

- SOVD 스타일 HTTP 요청·응답 경계 검증
- component, fault, data, operation 흐름 시연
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

프로덕션 형태의 빌드 결과를 실행하려면 다음 명령을 사용한다.

```bash
npm run build
npm start
```

더 긴 수동 흐름은 [`examples/demo.http`](examples/demo.http)에 있다.

## 주요 명령

| 명령 | 설명 |
|---|---|
| `npm run dev` | 기본 YAML 시나리오로 개발 서버 실행 |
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

이 경로들은 공식 OpenAPI를 연결하기 전의 PoC 프로파일이다. ISO 경로와 완전히
일치한다고 가정하면 안 된다.

## 설정

환경 변수는 [`.env.example`](.env.example)을 기준으로 한다. 필요하면 같은 내용을
`.env`에 복사하면 `dev`와 `start` 명령이 자동으로 읽는다.

| 변수 | 기본값 | 설명 |
|---|---|---|
| `HOST` | `127.0.0.1` | 수신 주소 |
| `PORT` | `3000` | HTTP 포트 |
| `SCENARIO_PATH` | `scenarios/demo.yaml` | 시작 시 로드할 시나리오 |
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
src/api/              HTTP routing, 인증 적용과 오류 응답
src/core/             전송·프로토콜 독립 port와 operation service
src/backends/         진단 backend 구현
src/platform/         설정, clock, ID, 인증과 logging
scenarios/            재현 가능한 가상 차량 상태
test/                 계약, backend 공통 계약, E2E 테스트
examples/             수동 확인용 요청
docs/                 아키텍처와 결정 기록
```

자세한 경계와 의존성 규칙은
[`docs/architecture.md`](docs/architecture.md)를 참고한다.

## 표준 계약 취급

기준 표준은 ISO 17978-3:2026 edition 1이다.

- 표준 출처와 체크섬: [`spec/source.lock.yaml`](spec/source.lock.yaml)
- PoC 지원 범위: [`spec/coverage.yaml`](spec/coverage.yaml)
- 사용자가 적법하게 취득한 로컬 계약: `spec/local/`

ISO 원본은 이용 조건을 확인하기 전에는 저장소에 커밋하지 않는다. 자세한 배경은
[`ADR-0001`](docs/adr/0001-standard-baseline.md)에 기록했다.

- [ISO 17978-3:2026](https://www.iso.org/standard/86587.html)
- [ISO 이용 조건](https://www.iso.org/terms-conditions-licence-agreement.html)

## 시뮬레이터

기본 시나리오는 HPC 1개와 ECU 2개를 제공한다. fault 삭제와 data 쓰기는 프로세스
메모리 상태를 변경하며 서버를 재시작하면 YAML 원본으로 초기화된다.

```bash
SCENARIO_PATH=scenarios/ecu-offline.yaml npm run dev
SCENARIO_PATH=scenarios/operation-timeout.yaml npm run dev
```

시뮬레이터 우선 결정은
[`ADR-0002`](docs/adr/0002-simulator-first.md)에 설명한다.

## 현재 제외 범위

- 실제 UDS/DoIP 통신
- software update, configuration과 bulk data
- logging, scripts와 subscriptions
- 영속 데이터베이스와 별도 worker
- 프로덕션 OAuth/OIDC 서버
- ISO 적합성 인증

