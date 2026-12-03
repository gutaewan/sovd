# ADR-0002: 첫 번째 진단 backend로 결정적 simulator를 사용한다

- 상태: Accepted
- 날짜: 2026-12-03

## 배경

초기 단계에는 실제 ECU, 차량 network와 UDS/DoIP 장비가 준비되어 있지 않다. API와
실제 hardware 연결을 동시에 개발하면 network 문제와 애플리케이션 문제를 분리하기
어렵고 CI에서 재현하기도 어렵다.

PoC는 먼저 다음 사항을 검증해야 한다.

- HTTP 경계와 내부 port 분리
- component, fault, data와 operation 동작
- offline과 timeout의 오류 변환
- 실제 backend로 교체 가능한 경계

## 결정

- 첫 backend는 YAML 시나리오 기반 simulator로 구현한다.
- 차량 상태는 process memory에 두고 재시작 시 시나리오 원본으로 초기화한다.
- loader는 시작 시 시나리오 구조를 검증한다.
- clock과 ID generator를 주입 가능하게 만든다.
- 각 테스트는 독립된 simulator 상태에서 시작한다.
- backend 경계는 작은 capability interface를 조합한다.
- 모든 후속 backend는 동일한 backend contract test를 통과해야 한다.
- simulator control API는 별도 interface로 제공하며 표준 diagnostic capability에 섞지 않는다.
- numeric resource는 주입된 clock으로 500 ms 간격의 결정적 표본을 생성할 수 있다.
- 표본은 `timestamp`, `quality`, `sequence`를 가지며 resource별 ring buffer에 보관한다.
- 측정값 임계치와 fault 활성화·해제를 시나리오 규칙으로 연결한다.
- simulator 전용 subscription은 filter와 cursor 기반 event 조회로 구현한다.

## 결과

### 장점

- hardware 없이 전체 HTTP 흐름을 반복 검증할 수 있다.
- timeout과 offline 상태를 결정적으로 재현할 수 있다.
- UDS/DoIP adapter 개발 전에 port의 적절성을 검증할 수 있다.
- CI와 수동 데모가 같은 차량 상태를 공유한다.
- UI에서 실패 상태를 주입하고 진단 API의 반응을 즉시 관찰할 수 있다.
- sleep 없이 waveform, 측정 이력과 자동 fault 인과관계를 검증할 수 있다.

### 비용과 제약

- 실제 network 지연, session, 보안 접근과 ECU별 특성을 완전히 재현하지 못한다.
- simulator가 실제 차량보다 이상적으로 동작할 위험이 있다.
- process 재시작 후 상태가 유지되지 않는다.
- 이력, subscription과 event journal은 process-local이며 크기가 제한된다.
- simulator subscription API는 ISO 17978 trigger/subscription transport 적합성을 주장하지 않는다.

실패 시나리오와 backend contract test로 이 한계를 명시적으로 관리한다.

## 검토한 대안

### 처음부터 UDS/DoIP 연결

실제성은 높지만 초기 문제 원인 분리가 어렵고 CI 재현성이 낮아 선택하지 않았다.

### OpenAPI 응답 mock만 사용

HTTP 형식은 검증할 수 있지만 fault 삭제, data 쓰기와 operation lifecycle을 검증하지
못해 선택하지 않았다.

### 데이터베이스 기반 simulator

영속성은 제공하지만 초기 실험에 불필요한 운영 복잡성을 추가하므로 선택하지 않았다.

## 후속 조건

실제 차량 연결이 필요해지면 `src/backends/uds-doip`를 추가한다. simulator는 제거하지
않고 회귀 테스트와 데모 backend로 유지한다.

