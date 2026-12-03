# ADR-0004: ODX/OTX 편집은 검증된 configured source에 한정한다

- 상태: Accepted
- 날짜: 2026-12-04

## 배경

실험 중 ODX와 OTX 구조를 확인하고 작은 변경을 반복하려면 원문 파일을 외부 편집기에서
수정하고 서버를 재시작하는 과정이 불편하다. 반면 HTTP client가 임의 파일 경로를 읽거나
문서 자체만 parse한 뒤 저장하게 하면 filesystem 노출, concurrent overwrite와
binding/runtime 파손 위험이 생긴다.

## 결정

- 워크벤치는 서버 설정의 `ODX_PATH`와 `OTX_PATH`만 다룬다.
- 조회 응답은 basename, 원문, SHA-256, 크기, version, subset 검증과 outline을 제공한다.
- ODX outline은 variant별 DOP/service/DTC, OTX outline은 document/package/procedure다.
- candidate 검증은 문서 자체와 현재 companion/binding/runtime project를 분리한다.
- `documentValid`과 `projectValid`이 모두 true인 draft만 저장한다.
- 저장에는 client가 읽은 `expectedSha256`을 요구하고 저장 직전에도 다시 비교한다.
- 기존 source를 같은 디렉터리의 `<filename>.bak`으로 보존하고, exclusive 임시 파일에
  기록·sync한 뒤 atomic rename한다.
- source absolute path는 응답과 validation message에 노출하지 않는다.
- 실행 중 backend는 startup snapshot을 유지한다. 변경 저장 후
  `runtimeApplied: false`, `requiresRestart: true`를 반환한다.
- 검증 수준은 `metadata-subset`이며 `officialXsdValidated: false`를 명시한다.
- API는 bearer 인증을 적용하고 ODX/OTX import backend에서만 등록한다.
- ISO 17978 적합성 평가는 이 기능의 범위가 아니다.

## 결과

- UI에서 구조 보기, raw XML 편집, 검증과 저장을 한 흐름으로 수행할 수 있다.
- 문법상 유효하지만 기존 binding을 깨뜨리는 변경도 저장 전에 발견한다.
- stale editor가 외부 변경을 덮어쓰지 않는다.
- 저장은 runtime hot reload가 아니므로 사용자가 적용 시점을 명시적으로 통제한다.
- 일반 filesystem editor, 공식 XSD validator 또는 범용 ODX/OTX authoring tool은 아니다.

## 검토한 대안

### 임의 path 편집 API

운영 편의보다 filesystem 노출 위험이 커서 선택하지 않았다.

### 문서 parse 성공만으로 저장

ODX/OTX reference가 binding과 runtime을 깨뜨릴 수 있어 전체 project validation을
저장 gate에 포함했다.

### 저장 즉시 backend hot swap

진행 중 operation, subscription cursor와 simulator state의 migration 규칙이 없으므로
선택하지 않았다. 현재는 재시작으로 적용 경계를 명확하게 유지한다.
