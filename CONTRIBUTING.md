# 贡献指南（Contributing）

欢迎下载源码修改、体验和提交新功能！如果你开发了好用的功能或修复了 Bug，可以通过 **Fork + Pull Request（PR）** 的方式提交给我们审核合并。

## 协作流程

### 1. Fork 本仓库
点击仓库右上角的 **Fork** 按钮，将本项目复制到你自己的 GitHub 账号下。

### 2. 克隆到本地并创建功能分支
```bash
git clone https://github.com/<你的用户名>/boss-activity-helper.git
cd boss-activity-helper
git checkout -b feat/你的功能名称
```
> 建议不要直接在 `main` 分支修改代码，而是为每个新功能或修复创建一个独立的分支（如 `feat/xxx` 或 `fix/xxx`）。

### 3. 本地开发与 Chrome 加载调试
1. 打开 Chrome 浏览器访问 `chrome://extensions`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择当前克隆的仓库根目录
4. 修改源码后，在扩展管理页点击插件卡片的 **刷新图标** 即可生效调试

### 4. 运行测试
提交代码前，请先确认测试通过：

```bash
# 运行单元测试（无需额外安装依赖）
node --test tests/unit.test.js

# 如需运行端到端测试（首次需安装 playwright）
cd tests
npm install
node e2e.mjs
```

### 5. 提交并推送到你的 Fork
```bash
git add .
git commit -m "feat: 简述你新增或修改的内容"
git push origin feat/你的功能名称
```

### 6. 发起 Pull Request（PR）
1. 推送后打开你自己的 GitHub 仓库页面，点击页面上方提示的 **Compare & pull request**
2. 确认目标仓库（base repository）为 `GSCSD1/boss-activity-helper` 的 `main` 分支
3. 按模板填写变更说明与测试情况，提交 PR 等待维护者审核与合并

## 同步上游最新代码
当原仓库更新后，可以通过以下方式将最新代码同步到你的 Fork：
- 在 GitHub 你的 Fork 仓库页面直接点击 **Sync fork** -> **Update branch**；或
- 在本地终端执行：
  ```bash
  git remote add upstream https://github.com/GSCSD1/boss-activity-helper.git
  git fetch upstream
  git checkout main
  git merge upstream/main
  ```

## 开发约定
- 保持原有配置存储结构向后兼容（`src/common.js` 中的 `normalizeStore`）
- 新增筛选逻辑或纯函数工具时，请在 `tests/unit.test.js` 中补充对应单元测试
- 切勿在提交中包含任何真实的 API Key、个人账号 Cookie 或敏感信息
