# PulseDock 성능 최적화 검토 기록 폴더 (`perf_reports`)

이 폴더는 PulseDock의 성능 개선 작업(`perf-fix` 브랜치) 및 검증 결과를 검토할 수 있도록 관련 기록과 로그를 모아둔 디렉터리입니다.

## 파일 구성 안내

1. **[PERF_OPTIMIZATION_REPORT.md](./PERF_OPTIMIZATION_REPORT.md)**:
   - 성능 최적화 작업 전체 보고서
   - 기존 문제점(자식 프로세스 폭증, CPU 30%) 원인 분석
   - 11개 수정 항목별 네이티브 구현 방식 정리
   - 수정 전/후 60초 벤치마크 결과 비교표
   - 빌드 산출물 및 검증 스크립트 안내

2. **[benchmark_installed_app.log](./benchmark_installed_app.log)**:
   - 배포 패키지(`PulseDock-Setup-1.0.0.exe`) 설치본을 실행하여 `test_spawn.ps1`로 측정한 60초간의 원본 콘솔 출력 로그
   - 자식 프로세스: **0개**, 평균 CPU: **1.51%**, 메인 RAM: **118.9 MB**

3. **[benchmark_dev_app.log](./benchmark_dev_app.log)**:
   - 개발 환경(`electron .`)에서 `test_spawn.ps1`로 측정한 60초간의 원본 콘솔 출력 로그
   - 자식 프로세스: **0개**, 평균 CPU: **1.42%**, 메인 RAM: **115.0 MB**

4. **검증 스크립트 실행 위치**:
   - 프로젝트 루트의 [../test_spawn.ps1](../test_spawn.ps1)을 통해 언제든지 60초 재검증을 수행할 수 있습니다.
