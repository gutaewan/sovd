# ADR-0003: ODX 정의, OTX 절차와 simulator runtime을 분리한다

- 상태: Accepted
- 날짜: 2026-12-04

## 배경

현재 PoC의 YAML 시나리오는 component, data, fault, operation 정의와 함께 파형,
sampling, 임계치 기반 fault 규칙과 operation 결과 같은 runtime 동작도 표현한다.
실제 진단 생태계와 연결하려면 정적 진단 데이터 정의에는 ODX를, 실행 가능한 진단
절차에는 OTX를 사용할 수 있다.

ODX, OTX와 simulator 시나리오는 목적이 다르다. ODX는 진단 service, request/response,
data coding, 물리값 변환, 단위와 DTC를 기술한다. OTX는 진단·시험 절차의 제어 흐름을
기술한다. 파형과 sampling, runtime fault 활성화 조건은 어느 쪽의 대체물도 아니며
simulator 동작으로 남아야 한다.

두 표준의 XML schema와 명세는 별도 이용 조건이 적용될 수 있다. 또한 OTX는 범용 제어
흐름과 확장 기능을 포함하므로 신뢰하지 않은 문서를 제한 없이 실행해서는 안 된다.

## 결정

- [`spec/odx-otx-import-profile.md`](../../spec/odx-otx-import-profile.md)를 이 PoC의
  비규범적 metadata import 프로파일로 사용한다.
- ODX 2.2.0의 제한된 XML 부분집합을 정적 catalog로 정규화한다. 현재 구현은
  `IDENTICAL` scalar DOP, unit, DTC, request/positive-response와 diagnostic service
  reference만 지원한다.
- OTX는 PUBLIC, 입력 0개, 빈 flow procedure의 ID와 이름만 import한다. executable
  content는 거부하며 `ProcedureIR` 또는 OTX interpreter를 제공하지 않는다.
- ODX는 현재 지원하는 data type, 단위, diagnostic service와 DTC metadata만 담당한다.
- OTX procedure metadata는 operation의 명시적 provenance를 제공하지만 operation의
  duration과 result를 계산하지 않는다.
- sine/linear waveform, sampling 주기, history, quality, fault rule, operation duration과
  고정 결과는 YAML runtime overlay가 담당한다.
- ODX/OTX object와 내부 resource의 연결은 원본 checksum과 XML ID를 포함한 명시적
  mapping으로 관리한다. 이름만으로 자동 연결하지 않는다.
- importer는 지원하지 않는 요소를 조용히 버리지 않고 `unsupported`, `ambiguous` 또는
  `invalid`로 보고한다. 실행은 완전히 `mapped`된 문서만 허용한다.
- XML/YAML 입력은 크기와 구조를 제한하고, DTD/entity·symlink·unknown construct를
  fail-closed 방식으로 거부한다.
- 표준 원본과 XSD는 이용 권한을 확인한 사용자가 Git 제외 로컬 경로에 배치한다.
- 출처, 버전, checksum과 라이선스 확인 상태는 별도 source lock에 기록한다.
- ISO 17978 적합성 평가는 이 PoC의 범위에서 제외한다.
- importer 검증 결과는 `metadata-subset`으로만 표시하며 공식 ODX/OTX XSD 검증으로
  표현하지 않는다.

## 결과

### 장점

- 정적 진단 정의, procedure identity와 simulator 동작의 책임이 분명해진다.
- 현재 live signal, causal fault와 operation 모델을 유지하면서 실제 ODX/OTX 자료를
  단계적으로 연결할 수 있다.
- OTX procedure reference와 HTTP operation의 연결을 추적할 수 있다.
- 지원하지 않는 XML 기능과 라이선스 상태가 명시적으로 드러난다.

### 비용과 제약

- 일반 ODX/PDX 또는 OTX/PTX 파일을 읽거나 실행하지 못한다.
- 공식 XSD가 없는 환경에서는 subset 구조·의미 검증만 가능하다.
- ODX 상속, 복합 data type, flash와 configuration은 별도 구현이 필요하다.
- OTX control flow와 extension은 전혀 실행하지 않는다.
- mapping 문서를 별도로 작성하고 유지해야 한다.

## 검토한 대안

### ODX를 YAML 시나리오의 완전한 대체물로 사용

ODX는 진단 정의를 제공하지만 signal waveform, simulator clock와 runtime fault rule을
정의하지 않으므로 선택하지 않았다.

### OTX 문서를 일반 프로그램처럼 직접 실행

실제 표준 의미를 넓게 수용할 수 있지만 공식 schema와 의미 규칙, extension adapter,
외부 I/O 정책, 취소와 자원 제한을 갖춘 별도 interpreter가 필요하다. 이번 milestone은
procedure metadata import로 제한했다.

### 이름 기반 자동 mapping

간단하지만 layer 간 중복 SHORT-NAME과 문서 개정에 취약하다. checksum과 ID 기반
명시적 mapping을 선택했다.

### 공식 schema와 예제를 저장소에 포함

개발 편의성은 높지만 이용·재배포 권한을 확인하지 않고 커밋하는 것은 안전하지 않아
선택하지 않았다.

## 호환성 범위

이 구현은 ASAM OTX Extensions의 SOVD action을 실행하지 않는다. 향후 extension을
도입하더라도 OTX core와 extension 사이의 정확한 version baseline 및 의미 mapping을
별도 결정해야 한다. ISO 17978 적합성 mapping은 수행하지 않는다.

## 참고

- [ASAM MCD-2 D (ODX)](https://www.asam.net/standards/detail/mcd-2-d/)
- [ASAM OTX Extensions](https://www.asam.net/standards/detail/otx-extensions/)
- [ISO 13209-2:2022](https://www.iso.org/standard/76976.html)

