# ODX/OTX import-backed simulator fixtures

이 디렉터리는 `odx-otx-import-v1` 실험 프로파일의 자체 작성 fixture를 담는다.

- `fixtures/demo.odx-metadata.xml`은 실제 ODX 2.2 element 이름을 사용하는 매우 좁은
  metadata fixture다. 공식 XSD로 검증한 ODX 문서나 `.odx-d` 파일이 아니다.
- `fixtures/demo.otx-metadata.xml`은 ISO OTX namespace와 document/procedure 구조를
  사용하지만 procedure metadata만 읽는다. OTX 실행 의미는 해석하지 않는다.
- `project.yaml`은 HTTP resource와 ODX DOP/service, OTX procedure를 명시적으로 묶는다.
- `runtime/demo.yaml`은 현재값, 활성 fault, signal과 procedure 결과를 제공한다.

이 importer는 ASAM MCD-2 D 또는 ISO 13209 적합성을 주장하지 않는다. 지원 profile 밖의
element, namespace, version, reference는 무시하지 않고 시작 단계에서 거부한다. 적법하게
취득한 공식 ODX/OTX/XSD 입력은 Git에서 제외된 `spec/local/`에 두고, 현재 부분집합을
넘어서는 문서는 별도의 strict loader와 라이선스 검토가 필요하다.

