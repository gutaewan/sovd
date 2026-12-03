# SOVD 계약 자료

이 디렉터리는 기준 표준과 PoC 지원 범위를 애플리케이션 코드에서 분리한다.

- `source.lock.yaml`: 기준 표준, 출처와 로컬 원본 체크섬 기록
- `coverage.yaml`: 이 PoC가 시뮬레이션하거나 제외한 HTTP 동작
- `local/`: 사용자가 적법하게 취득한 기계 판독 가능 계약의 로컬 배치 위치

`spec/local/`의 내용은 Git에 커밋하지 않는다. ISO 자료에 접근할 수 있다는 사실만으로
복제·변형·재배포 권한이 생긴다고 가정하지 않는다. 이용 조건을 확인한 뒤 원본의 실제
SHA-256을 `source.lock.yaml`에 기록한다.

현재 `coverage.yaml`의 operation ID와 경로는 PoC 내부 프로파일이다. 허가된
ISO 17978-3 OpenAPI를 연결하기 전까지 표준 적합성이나 완전한 경로 일치를 주장하지 않는다.

