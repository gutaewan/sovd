# SOVD 계약 자료

이 디렉터리는 기준 표준과 PoC 지원 범위를 애플리케이션 코드에서 분리한다.

- `source.lock.yaml`: 기준 표준, 출처와 로컬 원본 체크섬 기록
- `odx-source.lock.yaml`: ODX 기준과 로컬 schema/source 검증 상태
- `otx-source.lock.yaml`: OTX 기준과 로컬 schema/source 검증 상태
- `functional-profile.yaml`: 기능 참조, 형식 규칙, 프로젝트 확장과 구현 증거의 추적성
- `coverage.yaml`: 이 PoC가 시뮬레이션하거나 제외한 HTTP 동작
- `sovd-poc.openapi.yaml`: 현재 public HTTP surface의 프로젝트 소유 OpenAPI 3.1 계약
- `odx-otx-import-profile.md`: 실제 구현된 metadata-only import 부분집합
- `local/`: 사용자가 적법하게 취득한 기계 판독 가능 계약의 로컬 배치 위치

`spec/local/`의 내용은 Git에 커밋하지 않는다. ISO 자료에 접근할 수 있다는 사실만으로
복제·변형·재배포 권한이 생긴다고 가정하지 않는다. 이용 조건을 확인한 뒤 원본의 실제
SHA-256을 `source.lock.yaml`에 기록한다.

ISO 17978-2:2026은 기능 참조, ISO 17978-3:2026은 API 형식 참조로 유지한다. 현재
`coverage.yaml`의 operation ID와 경로 및 `sovd-poc.openapi.yaml`은 PoC 내부 계약이며
공식 ISO OpenAPI의 복제본이나 대체물이 아니다. ISO 17978 적합성 평가는 프로젝트
범위에서 제외하며, ODX/OTX 입력 검증 범위는 `odx-otx-import-profile.md`만을 기준으로
한다.

