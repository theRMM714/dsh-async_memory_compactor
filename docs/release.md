# 手动发布

- 发布由维护者在 GitHub 仓库的 **Actions** 页选择 **Release** 工作流，点击 **Run workflow** 手动触发；不随 push 或 tag 自动发布，且只允许从 `main` 运行。工作流定义见 `.github/workflows/release.yml`。
- 触发时选择 `bump`：`patch`（默认）、`minor` 或 `major`。目标 tag `v<version>` 已存在时工作流失败，不递增版本。
- 一次发布产生：递增 `package.json` 版本并提交到 `main`（`chore(release): v<version>`）、annotated tag `v<version>`、GitHub Release（正文含“支持版本”，DSH 范围读取 `engines.dsh`）与先构建再 `npm pack` 生成的 `dsh-async-memory-compactor-<version>.tgz` 资产。
- 工作流使用内置 `GITHUB_TOKEN`，需要 `contents: write`；不执行 npm publish，`private: true` 保持不变。
- 若启用 `main` 分支保护或 ruleset，需放行 GitHub Actions，否则版本提交与 tag 的原子推送会失败。
