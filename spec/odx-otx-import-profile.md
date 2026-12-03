# ODX/OTX Import Profile for the SOVD PoC

- 프로파일 ID: `odx-otx-import-v1`
- 상태: Experimental, non-normative
- 날짜: 2026-12-04

## 1. 목적과 적합성 경계

이 프로파일은 ODX 정적 진단 메타데이터와 OTX procedure 메타데이터를 현재 PoC의
결정적 simulator에 연결하는 **구현된 부분집합**을 정의한다. ODX 또는 OTX의 규범
문서를 대체하지 않는다. ISO 17978 적합성 평가는 이 프로파일의 범위에서 제외한다.

이 importer가 입력을 수락했다는 사실은 공식 XSD validation, 표준 적합성, 승인 또는
인증을 뜻하지 않는다.

## 2. 책임 분리

| 입력 | 현재 책임 | 현재 책임이 아닌 것 |
|---|---|---|
| ODX XML | variant, service, message-DOP 관계, scalar DOP, unit, DTC 메타데이터 | ECU 통신, coded message codec, 파형과 runtime fault 상태 |
| OTX XML | PUBLIC procedure의 ID와 이름 | procedure control-flow 실행, SOVD extension action, 결과 계산 |
| Binding YAML | ODX/OTX ID와 내부 component/data/fault/operation ID 연결 | 이름 기반 추론 |
| Runtime YAML | 초기값, signal, fault 상태/rule, operation duration/result | ODX/OTX 공식 계약 |
| HTTP adapter | normalized project를 현재 PoC resource에 노출 | 표준 적합성 보증 |

OTX procedure가 operation의 출처 메타데이터를 제공하지만, 현재 operation 실행은 OTX
flow가 아니라 runtime overlay의 duration/result를 사용한다.

## 3. 기준 버전

- ODX 어휘: ASAM MCD-2 D 2.2.0
- OTX Core 참고 기준: ISO 13209-2:2022
- OTX XML namespace: `http://iso.org/OTX/1.0.0`

공식 표준/XSD는 저장소에 포함하지 않는다. 저장소의 fixture는 importer 동작을 시험하기
위해 프로젝트가 작성한 metadata-only 예제이며 공식 예제나 표준 유효 문서라고 주장하지
않는다.

## 4. 구현된 ODX metadata subset

### 4.1 문서 모양

- 단일 regular XML file, 최대 256 KiB, symlink 금지
- `ODX/@MODEL-VERSION="2.2.0"`
- 하나의 `DIAG-LAYER-CONTAINER`
- 하나 이상의 `BASE-VARIANT`
- 문서 전체 `ID` 유일성

### 4.2 허용 메타데이터

- `SHORT-NAME`, `ID`, `ID-REF`
- `BASE-VARIANT` 내부의 local `UNIT-SPEC`, `UNIT`, `DISPLAY-NAME`
- scalar `DATA-OBJECT-PROP`
  - `STANDARD-LENGTH-TYPE`
  - 1–64 bit
  - 동일한 coded/physical base type
  - integer, float, string, boolean
  - `IDENTICAL` `COMPU-METHOD`만 지원
- `DTC-DOP`의 정적 `DTC` code/name
- `REQUEST`, `POS-RESPONSE`
- `PARAM` 유형 `VALUE`, `PHYS-CONST`, `CODED-CONST`, `RESERVED`
- `DIAG-SERVICE`와 request/positive-response reference

`VALUE`와 `PHYS-CONST`만 DOP reference로 수집한다. `CODED-CONST`와 `RESERVED`는
message 구조를 수락하기 위한 메타데이터이며 encoder/decoder를 제공하지 않는다.

### 4.3 binding 의미 규칙

- data read service: semantic `CURRENTDATA`, 대상 DOP가 positive response에 있어야 함
- data write service: semantic `CONFIGDATA`, 대상 DOP가 request에 있어야 함
- fault read/clear service: semantic `DTC`
- operation service: semantic `ROUTINE`
- `SHORT-NAME`이 같다는 이유만으로 자동 연결하지 않음

### 4.4 명시적 제외

- 공식 ODX XSD validation 및 일반 ODX/PDX 호환성
- ECU-VARIANT 상속, 여러 layer 병합, variant resolution
- `LINEAR`, `TEXTTABLE` 등 `IDENTICAL` 이외 conversion
- structure, table, multiplexed/dynamic data type
- negative response model, protocol/comparam 실행
- raw/coded ↔ physical value codec
- UDS/DoIP 또는 실제 ECU 통신
- flash, configuration, multiple ECU job와 Function Dictionary

지원 목록 밖의 element/attribute/key는 조용히 무시하지 않고 import를 실패시킨다.

## 5. 구현된 OTX procedure metadata subset

### 5.1 문서 모양

- 단일 regular XML file, 최대 256 KiB, symlink 금지
- root `otx`와 정확한 OTX namespace
- document version `1.0.0`
- 하나 이상의 procedure

### 5.2 허용 procedure

- `visibility="PUBLIC"`
- 안정적인 `id`와 `name`
- 빈 `specification`
- 빈 `realisation/flow`
- 입력 parameter 0개

Importer는 procedure ID/name을 operation binding에 사용하고 실행 source를
`runtime-overlay`로 표시한다.

### 5.3 명시적 제외

- expression, variable, parameter, assignment, condition과 loop
- procedure call, action, extension과 error handler
- OTX SOVD extension runtime
- arbitrary file/network/UI/external-code 접근
- PTX package
- 모든 executable flow

빈 flow가 아닌 procedure는 “부분 실행”하지 않고 시작 단계에서 거부한다. 현재 코드에는
`ProcedureIR` 또는 OTX interpreter가 없다.

## 6. Binding과 runtime overlay

`diagnostics/project.yaml`은 다음을 명시적으로 연결한다.

```yaml
profile: odx-otx-import-v1
entities:
  - id: battery-ecu
    odxVariantRef: BV.BatteryEcu
    data:
      - id: state-of-charge
        odxDopRef: DOP.StateOfCharge
        readServiceRef: SVC.ReadSoc
        writeServiceRef: SVC.WriteSoc
operations:
  - id: self-test
    entityId: central-hpc
    odxServiceRef: SVC.CentralSelfTest
    otxProcedureRef: proc.run-self-test
```

`diagnostics/runtime/demo.yaml`은 다음 runtime 항목만 담당한다.

- component behavior와 data 초기값
- linear/sine signal 정의
- 초기 fault status와 threshold fault rule
- operation duration 및 고정 result

Runtime component/data/fault/operation 집합은 imported project와 정확히 일치해야 한다.
값 type과 signal/fault-rule 대상 type도 시작 단계에서 검증한다.

## 7. Import pipeline

```text
safe file read
  → XML/YAML parse
  → exact namespace/version/profile check
  → fail-closed subset validation
  → ID/reference and service-message graph validation
  → explicit binding and semantic validation
  → runtime set/type validation
  → normalized diagnostic project
  → SimulatorBackend scenario
```

ODX/OTX source SHA-256과 version은 normalized project에 보존되고 `/readyz`에 공개된다.
`validation: metadata-subset` 표시는 공식 schema/checker 결과가 아님을 명시한다.

## 8. 문서 워크벤치

워크벤치는 `ODX_PATH`와 `OTX_PATH`로 지정한 두 파일만 조회·편집한다. request가 파일
경로를 선택할 수 없으며 응답에는 basename만 노출한다.

### 조회

- 원문 XML, SHA-256, byte 크기, version과 profile
- ODX outline: variant → DOP/service/DTC
- OTX outline: document/package → procedure
- startup source와 같으면 `runtimeApplied: true`

### 검증

`POST /simulator/api/diagnostic-documents/:kind/validate`는 두 단계를 분리한다.

1. candidate XML의 안전성, well-formedness와 metadata subset: `documentValid`
2. 현재 companion 문서, binding과 runtime을 결합한 project: `projectValid`

응답은 `validationLevel: metadata-subset`과 `officialXsdValidated: false`를 항상 명시한다.

### 저장

- 두 검증이 모두 성공한 draft만 저장
- client가 읽은 `expectedSha256`과 현재 파일을 비교하고 불일치 시 `409 conflict`
- 저장 직전 SHA-256을 다시 확인해 concurrent 외부 변경을 방지
- 기존 source를 같은 디렉터리의 `<filename>.bak`으로 보존
- target과 같은 디렉터리의 exclusive 임시 파일에 기록하고 sync 후 atomic rename
- invalid 또는 conflict save는 기존 파일을 변경하지 않음
- 저장된 정의는 실행 중 backend에 hot-swap하지 않음
- 변경된 source 응답은 `runtimeApplied: false`, `requiresRestart: true`

## 9. 입력 안전 제한

- XML `DOCTYPE`/`ENTITY` 금지
- XML well-formedness, 최대 32 depth와 10,000 parsed node
- XML/YAML byte 제한
- config가 지정한 regular file만 읽고 symlink 거부
- namespace prefix를 제거하지 않으며 foreign/prefixed root 거부
- unknown element, attribute와 YAML key 거부
- duplicate ID, unresolved reference와 semantic mismatch 거부
- archive, XInclude, remote schema resolution과 자동 외부 파일 탐색 없음

입력 경로는 서버 운영자가 시작 설정으로 제공하며 HTTP client가 선택할 수 없다. 이
프로파일은 arbitrary filesystem path를 안전한 tenant boundary로 만들지 않는다.

## 10. 소스와 라이선스

- [`odx-source.lock.yaml`](odx-source.lock.yaml)
- [`otx-source.lock.yaml`](otx-source.lock.yaml)
- 사용자가 적법하게 취득한 로컬 자료: Git에서 제외된 `spec/local/`

공식 명세, XSD 또는 예제를 사용하려면 이용·재배포 권한, 정확한 version과 checksum을
확인해야 한다. 확인 전에는 source lock의 상태를 `verified`로 바꾸지 않는다.

## 11. 검증 증거

현재 repository test가 확인하는 내용:

- demo ODX/OTX → normalized project → simulator 변환
- entity/data/fault/operation mapping과 연속 signal 동작
- DTD/entity, XML size, namespace/version과 executable OTX 거부
- broken reference, service semantic과 runtime type/집합 validation
- configured source의 exact round trip과 outline 생성
- document/project validation 분리와 project-breaking save 거부
- atomic save, stale SHA-256 conflict와 invalid-save 무변경
- symlink, oversized input, absolute path 노출과 비대상 backend route 차단

공식 ODX/OTX XSD validation은 구현하지 않았으며 ISO 17978 적합성 평가는 범위 밖이다.
