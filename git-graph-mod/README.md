# git-graph-mod

Claude Code Mod：在 Claude Code 会话里放一个 Git Graph 风格的分支提交面板（类似 VS Code Git Graph 的核心体验）。

- 适用于 Claude Code CLI / Claude Desktop Code tab（Mods 需要 Claude Code ≥ 2.1.287，Desktop Code tab ≥ 2.1.286；当前在本机 CLI 2.1.353 验证）
- 纯本地、只读 git 仓库，不改任何仓库内容

## 功能

- **Graph 列**：彩色 lane 树线 + 提交圆点；分支/合并按 parents 计算 lane，合并有贝塞尔连接曲线
- **提交列**：`Graph | Description | Date | Author | Commit`（固定列宽对齐；窄面板自动隐藏 Date / Author）
  - Description 超宽省略（`truncate-end`）
- **点击行尾三角 `▶ / ▼`**：在该行正下方就地展开 / 收起详情（完整 subject、40 位 hash、author · date、refs、parents）；展开块左侧树线用与行内同坐标/同线宽的 SVG 续接，保持连续
- **自动刷新**：
  - kqueue 文件事件监听 `.git`（HEAD / refs / logs / packed-refs 等），分支切换、checkout、commit 后自动刷新（250ms 去抖），非轮询
  - 事件触发：`turn.complete`、`prompt.submit`
  - 工具栏「刷新」按钮（hotkey `r`）
- 打开方式：会话启动时自动 `$.ui.open({ id: 'git-graph', title: 'Git Graph', placement: 'widget' })`；或输入 `/git-graph-smoke`

## 文件

```
git-graph-mod/
├── .claude-plugin/plugin.json   # 插件清单
├── hooks/hooks.json             # {"modules": ["./register.tsx"]}
├── hooks/register.tsx           # mod 主模块：git log 读取、lane 布局、渲染
├── hooks/watch_git.py           # /usr/bin/python3 kqueue 监听 .git 变化
└── README.md
```

> `.claude-plugin/types/`、`tsconfig.json` 由引擎加载插件时自动生成（API 类型定义），不需要打包/手改。

## 安装

### 方式 A：skills-dir 自动加载（推荐）

```bash
ln -sfn /path/to/git-graph-mod ~/.claude/skills/git-graph-mod
claude plugin list        # 应显示 git-graph-mod@skills-dir · loaded
```

新开会话自动生效；移除：`rm ~/.claude/skills/git-graph-mod`。

### 方式 B：CLI 指定插件目录

```bash
claude --plugin-dir /path/to/git-graph-mod
# 进入会话后输入：/git-graph-smoke
```

## 使用

- 面板打开后：点每行最右侧的 `▶` 展开该提交的详情（`▼` 收起）；点「刷新」或按 `r` 手动刷新
- 在另一个终端切分支 / `git commit` / `git checkout`，面板约 0.3 秒内自动更新
- 回复 Claude 的一轮结束时也会自动刷新

## 实现要点

- 数据：`git log --all --date-order --parents -n 60 --date=short --pretty=format:%H%x1f%P%x1f%D%x1f%an%x1f%ad%x1f%s`
- lane 布局：按提交顺序维护活跃 lane 数组；首个父提交沿用当前 lane，额外父提交开新 lane 或复用已追踪 lane
- 详情折行：按显示宽度（CJK / 全角 / emoji 记 2 列）手动折行，使左侧树线行数可与详情卡片高度对齐
- 自动刷新：`$.process.spawn` 启动 `hooks/watch_git.py`，`select.kqueue` + `EVFILT_VNODE` 监听 `.git` 下文件事件；stdout 输出 `CHANGED` 时触发 `git log` 重载
- 依赖：macOS 自带 `/usr/bin/python3`（3.9+）用于监听；若启动失败会静默降级为事件触发 + 手动刷新

## 已知限制

- **行本身不可点击**：Mod 元素模型中只有 `Button` 能响应点击（`Box`/`Text` 无 onPress，`ui.pointer` 仅 Backdrop），因此展开触发点是行尾三角按钮
- **不能直接放进 session rail（右侧 activity panel）**：`placement: 'widget'` 只是请求，Desktop 自行决定座位；如需小窗需在 Desktop 里最小化 pane
- Mods API 为 early access（类型定义随引擎版本生成，引擎写入 `.claude-plugin/types/`）；升级 Claude Code 后如接口变化需按新 `.d.ts` 调整
- 列表分页加载：首屏 60 条（`PAGE_STEP = 60`），加载时多取 1 条判断是否还有更多；滚到接近底部自动加载下一批，也可点底部「加载更多 ↓」按钮；全部加载完显示「已全部加载（N 条）」；超过面板高度靠 Pane 原生滚动（聚焦面板后方向键 / 鼠标滚轮）；窄面板（`bodyColumns < 78`）隐藏 Date / Author 两列
- 多分支：多条 lane 追踪到同一提交（分叉汇回 / merge 汇合）时会合并回收多余 lane，并在该提交行画汇入圆点的曲线；八爪鱼 merge（>2 父）按顺序分配 lane，未做专门的 octopus 优化

## 版本记录

| 版本 | 内容 |
|---|---|
| v1-v2 | 最小 mod：`/git-graph-smoke` 开 Pane，文本列表显示 git log（CLI 验证） |
| v3 | 装入 skills-dir；原生元素替换整张 Svg；悬停详情卡、点选、刷新按钮 |
| v4 | 每行小 Svg 画 lane/合并曲线；列 Graph/Description/Date/Author/Commit |
| v5-v6 | 固定宽 Box 列解决对齐；完整不截断详情；详情移到底部 |
| v7 | 去掉悬停详情，改为点击行尾按钮在行下方就地展开/收起 |
| v8 | 详情卡片背景/边框/字段标签；展开行高亮 |
| v9 | 树线改用绝对定位长 SVG + overflow hidden 续接，对齐且连续；详情卡占满宽度 |
| v10 | 去掉定时轮询，改 kqueue 监听 `.git` + `prompt.submit`/`turn.complete` 事件；三角按钮 `▶/▼` 调为中性灰加粗并收窄贴紧 hash 列 |
| v11 | 修复多分支 lane 回收（同一提交被多条 lane 追踪时合并到首条 lane，其余清空并画汇入曲线）；详情文本改为 surface 自动折行，充分利用卡片宽度 |

### v11.1

- 修复 merge 提交行中 extra parent 新建 lane 的冗余竖线：该 lane 只画从圆点出发的弯曲汇出线，不再额外画『中线→行底』的竖线（避免下一行竖线视觉上向上伸出一截）

### v11.2

- merge 提交行的汇出曲线：起止切线竖直（平滑接入下一行目标 lane 的竖线，不再横向拐进竖线）；曲线颜色改为目标 lane 的颜色，使分支从分叉点到各提交颜色统一

### v12

- 列表不再截断到 20 行（`PANE_ROWS = MAX_COMMITS`），提交超过面板高度时由 Pane 原生滚动查看；测试仓库追加 30 条 `test: 滚动测试提交 xx` 提交（共 39 条）

### v13

- 动态加载：`limit` 初始 60，`load()` 用 `-n limit+1` 判断 `hasMore`；`loadMore()` 每次 +60 并重载（顺序稳定，已显示行不变）
- `ui.render` 读取 `e.props.scroll`（offset/bodyRows），滚动接近底部自动触发 `loadMore`；列表底部有「加载更多 ↓」按钮和「已全部加载（N 条）」提示

## License

GPL-2.0-only（GNU General Public License v2.0），见仓库根目录 `LICENSE`。
