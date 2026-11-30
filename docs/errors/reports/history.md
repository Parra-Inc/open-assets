# Error audit history

| Date | Layer 1 errors | Layer 2 groups | Grafana alerts | Verdict | Report |
| --- | --- | --- | --- | --- | --- |
| 2026-11-12 | 0 | 0 | 0 firing | clean; 81 404 fetch spans are scanner probes | [report](./2026-11-12-error-audit.md) |
| 2026-11-16 | 0 | 0 | 0 firing | clean; 1,231 404/405 fetch spans (71.95%) are scanner probes | [report](./2026-11-16-error-audit.md) |
| 2026-11-20 | 0 | 0 | 0 firing | clean; ~1,251 404/405 fetch spans (web 58.23%, docs 36.94%) are scanner/crawler probes | [report](./2026-11-20-error-audit.md) |
| 2026-11-25 | 0 | 0 | 0 for this app (fleet: 1 firing, GitHub billing) | clean; 401 web and 338 docs client fetch spans (40.37%) are scanner probes and guessed paths, server spans 0 errors | [report](./2026-11-25-error-audit.md) |
