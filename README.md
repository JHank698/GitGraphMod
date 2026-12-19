# GitGraphMod

Claude Code Mod：为会话提供一个 Git Graph 风格的分支提交面板（只读本地 git 仓库）。

[English](README.en.md) ｜ 插件详细说明见 [git-graph-mod/README.md](git-graph-mod/README.md)

## 功能

- **Graph 列**：彩色 lane 树线 + 提交圆点；按 parents 计算 lane，分叉/合并/汇合有平滑贝塞尔曲线，颜色随目标 lane 统一
- **提交列**：`Graph | Description | Date | Author | Commit`（固定列宽对齐，Description 超宽省略；窄面板自动隐藏 Date / Author）
- **行内展开详情**：点击行尾 `▶ / ▼` 在该行下方就地展开/收起完整详情（subject、40 位 hash、author · date、refs、parents）；展开块左侧树线用与行内同坐标/同线宽的 SVG 续接，保持连续
- **自动刷新**：kqueue 监听 `.git` 文件事件（分支切换 / checkout / commit 自动更新，250ms 去抖），并配合 `turn.complete`、`prompt.submit` 事件；也可点「刷新」或按 `r` 手动刷新
- **动态加载**：首屏 60 条，滚动接近底部自动加载下一批（每次 +60），底部也有「加载更多 ↓」按钮；全部加载完显示「已全部加载（N 条）」

## 环境要求

- Claude Code（Mods 需 ≥ 2.1.287；Desktop Code tab ≥ 2.1.286）。Mods API 为 early access，类型定义以引擎在 `.claude-plugin/types/` 下生成的为准
- macOS：`/usr/bin/python3`（3.9+）用于 kqueue 文件监听；不可用时静默降级为事件触发 + 手动刷新
- Desktop App 的 Pane 中渲染完整 SVG 图形；CLI 终端等无 `Svg` 元素的 surface 退化为字符版 lane（`●` / `│`）

## 安装

方式 A：skills-dir 自动加载（推荐）

```bash
ln -sfn /path/to/GitGraphMod/git-graph-mod ~/.claude/skills/git-graph-mod
claude plugin list      # 应显示 git-graph-mod@skills-dir · loaded
```

新开会话自动生效；移除：`rm ~/.claude/skills/git-graph-mod`。

方式 B：CLI 指定插件目录

```bash
claude --plugin-dir /path/to/GitGraphMod/git-graph-mod
```

## 使用

- 会话启动时自动打开 Git Graph 面板（`placement: 'widget'` 请求）；也可在会话里输入 `/git-graph-smoke` 打开 / 聚焦
- 点击每行末尾的 `▶` 展开该提交详情（`▼` 收起）
- 在其它终端切分支、`git commit`、`git checkout` 后约 0.3 秒内自动刷新；回复 Claude 的每轮结束也会刷新
- 列表超过面板高度时聚焦面板滚动（方向键 / 滚轮）；滚到底部附近自动加载更多

## 目录结构

```
GitGraphMod/
├── README.md / README.en.md   # 本文件与英文版
├── LICENSE                    # GPL-2.0
└── git-graph-mod/             # 插件本体
    ├── .claude-plugin/plugin.json
    ├── LICENSE
    ├── README.md              # 插件详细说明与版本记录
    └── hooks/
        ├── hooks.json
        ├── register.tsx       # mod 主模块：git log 读取、lane 布局、渲染
        └── watch_git.py       # python3 kqueue 监听 .git 变化
```

## 已知限制

- **行本身不可点击**：Mod 元素模型中只有 `Button` 能响应点击（`Box`/`Text` 没有 onPress，`ui.pointer` 仅 Backdrop），展开触发点是行尾三角按钮
- **不能直接放进 Desktop 的 session rail / activity panel**：`placement: 'widget'` 只是请求，实际座位由 Desktop 决定
- 合并曲线按 `git log --date-order` 顺序分配 lane，支持多分支分叉/汇入回收；八爪鱼 merge（>2 父）未做专门优化
- 未做虚拟滚动：已加载的行全部渲染
- Mods API 为 early access，升级 Claude Code 后接口可能变化

## License

GPL-2.0-only（GNU General Public License v2.0），见 [LICENSE](LICENSE)。
