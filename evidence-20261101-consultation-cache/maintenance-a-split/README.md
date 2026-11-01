# Maintenance A split — local evidence only

This directory preserves exact JSON copies of the local A1 and A2 result/summary pairs, the seven-test split validation, and the earlier CI snapshot for commit 8ec888922eabf41888801cdc8d95851641145104. The local validation SHA-256 is 5c2bd2b70c78acc8b5e4883ee5acd9d7e04f84cabb2d221166e3d31fb70479ce.

A1 passed 11 native checks and A2 passed 12 native checks; both report all local clusters stopped. These observations cover A1/A2 only, not all maintenance suites, all 13 official checks, HTTP SLO or 100-machine capacity. The application and SQL hot path were unchanged: hot 225ec4510b3e96b0a2e44b8a886fe39e797cab07632a1d823c96d1facf08ec89, read body 5d2005243beffc8c6d708efa77b51a75.

The CI JSON is the historical pre-split 8ec snapshot: 12 of 13 checks passed and the previous unsplit native job hit its 20-minute timeout. It is not proof that the updated split workflow passed CI. The result and summary files retain their own source/input provenance.

SHA256SUMS covers every copied file and this README. Secret-pattern/schema scans passed. No heavy archive, new test, remote query, SQL execution, policy change, commit or push was performed by this copy unit.
