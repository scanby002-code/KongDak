# PulseDock 성능 최적화 검토 기록 폴더 (`perf_reports`)

이 폴더는 PulseDock의 성능 개선 작업(`perf-fix` 브랜치) 및 검증 결과를 검토할 수 있도록 관련 기록과 로그를 모아둔 디렉터리입니다.

## 파일 구성 안내

1. **[PERF_OPTIMIZATION_REPORT.md](./PERF_OPTIMIZATION_REPORT.md)**:
   - 성능 최적화 작업 전체 최종 보정 보고서
   - 기존 문제점(자식 프로세스 폭증, CPU 부하) 근본 원인 분석
   - 11개 수정 항목별 네이티브 구현 방식 정리
   - **M0 기준선 vs M1 정밀 측정 비교표 (동일한 20ms 고주파 감지 도구 적용)**
   - 설치본(PulseDock-Setup) 트레이 아이콘 오류 원인 분석 및 해결 내역 (Item 5)
   - M2 이관 계획 (NVML 직접 호출)

2. **[benchmark_m0_baseline.txt](./benchmark_m0_baseline.txt)**:
   - 수정 전 원본 커밋(`3f1d0ca`)을 체크아웃하여 `test_spawn.ps1`로 정밀 측정한 60초 기준선 원본 로그
   - 60초간 총 **389개**의 자식 프로세스(PowerShell 65개, cmd 93개, conhost 123개, ROUTE 44개, NETSTAT 38개 등) 연쇄 스폰 내역 상세 기록

3. **[benchmark_m1_installed.txt](./benchmark_m1_installed.txt)**:
   - M1 정식 설치본(`PulseDock-Setup-1.0.0.exe`) 환경에서 `test_spawn.ps1`로 정밀 측정한 60초 원본 콘솔 출력 로그
   - 1초 주기 si 루프 박멸 완료, 5초 주기 `nvidia-smi` 12회 실행 및 통합 CPU 1.50%, 메인 RAM 109.5 MB 기록

4. **[benchmark_m1_dev.txt](./benchmark_m1_dev.txt)**:
   - 개발 환경(`electron .`)에서 측정한 60초 원본 콘솔 출력 로그

5. **검증 스크립트 실행 위치**:
   - 프로젝트 루트의 [../test_spawn.ps1](../test_spawn.ps1)을 통해 언제든지 60초 실시간 재검증을 수행할 수 있습니다.
