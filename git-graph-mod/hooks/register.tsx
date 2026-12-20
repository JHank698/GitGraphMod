import type { EngineInterface, Register } from 'claude-code'

// git-graph-mod v8：Git Graph 风格
// - Graph 列：Desktop 每行一个小 Svg 画彩色 lane/连线/提交点；其他 surface 用 ●/│ 字符
// - 列对齐：固定宽度 Box 列（字符格），全部左对齐；Description 在固定宽 Box 内 truncate-end
// - 详情：点击行尾 ▸/▾ 按钮在该行下方就地展开/收起；展开块左侧 Graph 列用 │ 字符续接 lane 线，保持树线不断
// - 工具栏「刷新」按钮（hotkey r）+ turn.complete 自动刷新
const PANE_ID = 'git-graph'
const PAGE_STEP = 60
const WIDGET_ROWS = 10
const ROW_SVG_H = 20
const LANE_GAP = 14
const LANE_PAD = 8
const DATE_W = 10
const AUTHOR_W = 9
const HASH_W = 8
const BTN_W = 1

type Commit = {
  hash: string
  parents: string[]
  refs: string
  author: string
  when: string
  subject: string
}

type Row = {
  commit: Commit
  lane: number
  before: boolean[]
  after: boolean[]
  parentLanes: { hash: string; lane: number }[]
  mergeIns: number[]
}

type DetailLine = {
  text: string
  bold?: boolean
  dim?: boolean
  color?: string
}

let commits: Commit[] = []
let rows: Row[] = []
let status = '尚未加载'
let selected: string | null = null
let watching = false
let pendingReload = false
let limit = PAGE_STEP
let hasMore = false
let loadingMore = false

const PALETTE = ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#f472b6', '#facc15', '#22d3ee']

const laneColor = (lane: number): string => {
  const n = PALETTE.length
  return PALETTE[((lane % n) + n) % n] ?? '#f59e0b'
}

const parseLog = (out: string): Commit[] => {
  const list: Commit[] = []
  for (const line of out.split('\n')) {
    if (line.trim() === '') continue
    const parts = line.split('\x1f')
    const hash = (parts[0] ?? '').trim()
    if (hash === '') continue
    const parents = (parts[1] ?? '').trim()
    list.push({
      hash,
      parents: parents === '' ? [] : parents.split(' '),
      refs: (parts[2] ?? '').trim(),
      author: (parts[3] ?? '').trim(),
      when: (parts[4] ?? '').trim(),
      subject: (parts[5] ?? '').trim(),
    })
  }
  return list
}

// 按 git log 顺序给每个提交分配 lane：首个父提交留在当前 lane，额外父提交开新 lane / 复用已追踪的 lane
const layout = (list: Commit[]): Row[] => {
  const active: (string | null)[] = []
  const out: Row[] = []
  for (const commit of list) {
    const before = active.map(v => v !== null)
    const matched: number[] = []
    for (let i = 0; i < active.length; i++) {
      if (active[i] === commit.hash) matched.push(i)
    }
    let lane = matched.length > 0 ? matched[0]! : -1
    if (lane === -1) {
      lane = active.length
      active.push(commit.hash)
    }
    // 多条 lane 追踪到同一个提交（分叉汇回 / merge 汇合）：合并到 matched[0]，其余 lane 回收
    const mergeIns = matched.slice(1)
    for (const m of mergeIns) active[m] = null
    const parentLanes: { hash: string; lane: number }[] = []
    const first = commit.parents[0]
    if (first !== undefined) {
      active[lane] = first
      parentLanes.push({ hash: first, lane })
      for (const p of commit.parents.slice(1)) {
        let pl = active.indexOf(p)
        if (pl === -1) {
          pl = active.indexOf(null)
          if (pl === -1) {
            pl = active.length
            active.push(p)
          } else {
            active[pl] = p
          }
        }
        parentLanes.push({ hash: p, lane: pl })
      }
    } else {
      active[lane] = null
    }
    while (active.length > 0 && active[active.length - 1] === null) active.pop()
    const after = active.map(v => v !== null)
    out.push({ commit, lane, before, after, parentLanes, mergeIns })
  }
  return out
}

const load = async ($: EngineInterface) => {
  try {
    // 多取 1 条用来判断是否还有更早的提交
    const r = await $.process.run([
      'git', 'log', '--all', '--date-order', '--parents', '-n', String(limit + 1), '--date=short',
      '--pretty=format:%H%x1f%P%x1f%D%x1f%an%x1f%ad%x1f%s',
    ])
    if (r.exitCode !== 0) {
      commits = []
      rows = []
      hasMore = false
      status = 'git 失败：' + r.stderr.trim().slice(0, 160)
    } else {
      const all = parseLog(r.stdout)
      hasMore = all.length > limit
      commits = hasMore ? all.slice(0, limit) : all
      rows = layout(commits)
      status = `共 ${commits.length} 条${hasMore ? '（还有更多）' : ''} · ${new Date().toLocaleTimeString()}`
      if (selected !== null && !commits.some(c => c.hash === selected)) selected = null
    }
  } catch (err) {
    commits = []
    rows = []
    hasMore = false
    status = '执行失败：' + String(err).slice(0, 160)
  }
  $.ui.invalidate('ui.render')
}

// 动态加载更多：每次多取 PAGE_STEP 条（同一 git log 顺序，已显示的行不变）
// 确保 Git Graph 面板已打开：session.start 首次打开可能因为「unasked 打开」的宽度门槛
// 而在桌面端不显示；在用户发消息（prompt.submit，属于 asked）时再补一次
const ensureOpen = async ($: EngineInterface) => {
  try {
    const panes = await $.ui.panes()
    // 已打开且已放置就不动；若 session.start 时打开但未放置（unasked 受宽度门槛限制），这里重新 open 一次
    // （prompt.submit 属于“用户发起的 asked”上下文，任意宽度都会放置）
    if (panes.some(p => p.id === PANE_ID && p.isPlaced)) return
    await $.ui.open({ id: PANE_ID, title: 'Git Graph', placement: 'widget' })
  } catch {
    // 忽略
  }
}

const loadMore = async ($: EngineInterface) => {
  if (loadingMore || !hasMore) return
  loadingMore = true
  try {
    limit += PAGE_STEP
    await load($)
  } finally {
    loadingMore = false
  }
}

// 变更去抖：git 一次 checkout/commit 会连续写多个文件，250ms 内合并成一次刷新
const scheduleLoad = ($: EngineInterface) => {
  if (pendingReload) return
  pendingReload = true
  $.clock.after(250, () => {
    pendingReload = false
    void load($)
  })
}

// 文件监听（替代轮询）：spawn 一个 /usr/bin/python3 kqueue 小脚本监听 .git 下的 VNODE 事件，
// 分支切换 / checkout / commit 时 stdout 输出 CHANGED，触发刷新
const startWatch = async ($: EngineInterface) => {
  if (watching) return
  watching = true
  try {
    const repo = await $.session.repo()
    if (repo === null) {
      watching = false
      return
    }
    const r = await $.process.run(['git', 'rev-parse', '--absolute-git-dir'])
    if (r.exitCode !== 0) {
      watching = false
      return
    }
    const gitDir = r.stdout.trim()
    const script = `${$.plugin.root}/hooks/watch_git.py`
    const stream: any = $.process.spawn({ argv: ['/usr/bin/python3', '-I', script, gitDir] })
    for await (const chunk of stream) {
      const c: any = chunk
      if (typeof c?.text === 'string' && c.text.includes('CHANGED')) scheduleLoad($)
    }
  } catch {
    // 忽略：监听失败时仍可手动刷新
  }
  watching = false
}

// Desktop：每行一个小 SVG，画经过本行的 lane 竖线、提交点、以及指向额外父提交的合并曲线
const rowSvg = (r: Row, maxLane: number): { source: string; width: number } => {
  const width = LANE_PAD * 2 + maxLane * LANE_GAP
  const H = ROW_SVG_H
  const cy = H / 2
  const cx = (k: number) => LANE_PAD + k * LANE_GAP
  const parts: string[] = []

  const mergeInSet = new Set(r.mergeIns)
  // 由 extra parent 新建出来的 lane：本行不画通用竖线（连接只由下面的弯曲线承担），
  // 否则下一行开始的竖线看起来会向上多伸出一截
  const mergeOutNew = new Set(
    r.parentLanes.filter(p => p.lane !== r.lane && r.before[p.lane] !== true).map(p => p.lane),
  )
  for (let k = 0; k <= maxLane; k++) {
    if (mergeInSet.has(k) || mergeOutNew.has(k)) continue
    const b = r.before[k] === true
    const a = r.after[k] === true
    if (!b && !a) continue
    const y1 = b ? 0 : cy
    const y2 = a ? H : cy
    parts.push(`<line x1="${cx(k)}" y1="${y1}" x2="${cx(k)}" y2="${y2}" stroke="${laneColor(k)}" stroke-width="1.5"/>`)
  }
  // 汇入曲线：从上方 lane k 的顶端弯入本提交圆点
  for (const k of r.mergeIns) {
    const x1 = cx(k)
    const x2 = cx(r.lane)
    parts.push(`<path d="M${x1},0 C${x1},${cy} ${x2},${cy * 0.5} ${x2},${cy}" stroke="${laneColor(k)}" stroke-width="1.5" fill="none"/>`)
  }
  for (const p of r.parentLanes) {
    if (p.lane === r.lane) continue
    const x1 = cx(r.lane)
    const x2 = cx(p.lane)
    const k = H * 0.35
    // 汇出曲线：起点/终点切线都竖直，平滑接入目标 lane 下一行的竖线；颜色用目标 lane 的颜色，保证分支颜色统一
    parts.push(`<path d="M${x1},${cy} C${x1},${cy + k} ${x2},${H - k} ${x2},${H}" stroke="${laneColor(p.lane)}" stroke-width="1.5" fill="none"/>`)
  }
  parts.push(`<circle cx="${cx(r.lane)}" cy="${cy}" r="3.2" fill="${laneColor(r.lane)}" stroke="#0b0d12" stroke-width="1"/>`)

  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">${parts.join('')}</svg>`,
    width,
  }
}

// 非 Desktop surface（无 Svg）的字符版 graph gutter
const gutterText = (r: Row, maxLane: number): string => {
  let s = ''
  for (let k = 0; k <= maxLane; k++) {
    const b = r.before[k] === true
    const a = r.after[k] === true
    const ch = k === r.lane ? '●' : (b || a ? '│' : ' ')
    s += ch + (k < maxLane ? ' ' : '')
  }
  return s
}

// 详情连接线：Desktop 用 Svg（与行 SVG 同 x 坐标/线宽）；其他 surface 无 Svg，返回空占位
const connectorSvg = (els: any, source: string, width: number, height: number, isDesktop: boolean) => {
  if (!isDesktop) return null
  const { Svg } = els
  return <Svg source={source} alt="" width={width} height={height} />
}

const renderView = (
  els: any,
  e: any,
  graph: (r: Row, maxLane: number) => any,
  onRefresh: () => Promise<void>,
  onPick: (hash: string) => void,
  onLoadMore: () => void,
) => {
  const { Box, Text, Button } = els
  const compact = e.props.placement === 'widget'
  const isDesktop = e.surface === 'desktop'
  const shown: Row[] = compact ? rows.slice(0, WIDGET_ROWS) : rows
  const maxLane = shown.reduce(
    (m: number, r: Row) => Math.max(m, r.lane, r.before.length - 1, r.after.length - 1, ...r.parentLanes.map(p => p.lane)),
    0,
  )

  const total = Math.max(24, Math.floor(Number(e.props.bodyColumns) || 100))
  const graphCols = isDesktop
    ? Math.max(2, Math.ceil((LANE_PAD * 2 + maxLane * LANE_GAP) / 8))
    : maxLane * 2 + 1
  const wide = total >= 78
  // 固定列宽：graph | desc | [date | author] | commit | ▸/▾
  const fixedCols = graphCols + 1 + (wide ? DATE_W + AUTHOR_W + 2 : 0) + HASH_W + BTN_W + 1
  const descW = Math.max(12, total - fixedCols)
  // 详情卡片占满剩余宽度（graph 列 + gap 之后）
  const graphBoxCols = graphCols
  const cardW = Math.max(20, total - graphBoxCols - 2)
  // 详情文本：交给 surface 按实际卡片宽度折行（不再手动按字符数折行，充分利用宽度）
  // 滚动接近底部时自动加载更多（scroll 由引擎维护并通过 ui.render 回传）
  const sc = e.props.scroll
  if (!compact && hasMore && !loadingMore && sc && sc.bodyRows > 0 && sc.offset + sc.bodyRows + 3 >= shown.length) {
    onLoadMore()
  }

  const detailLines = (c: Commit): DetailLine[] => [
    { text: c.subject, bold: true },
    { text: 'commit: ' + c.hash, color: 'suggestion' },
    { text: 'author: ' + c.author + ' · ' + c.when, dim: true },
    { text: 'refs: ' + (c.refs !== '' ? c.refs : '（无 refs）'), color: 'success' },
    { text: 'parents: ' + (c.parents.join(' ') || '（根提交）'), dim: true },
  ]

  // 展开详情块：用与行 SVG 相同坐标/线宽的绝对定位长 SVG 作连接线（被外层 overflow hidden 裁到行高），
  // 右侧是详情卡片；位置与顶层 Graph 列的 lane 精确对齐
  const detailView = (r: Row) => {
    const dlines = detailLines(r.commit)
    const H = 900
    const parts: string[] = []
    for (let k = 0; k <= maxLane; k++) {
      if (r.after[k] !== true) continue
      const x = LANE_PAD + k * LANE_GAP
      parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${laneColor(k)}" stroke-width="1.5"/>`)
    }
    const gW = LANE_PAD * 2 + maxLane * LANE_GAP
    const connSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${gW}" height="${H}" viewBox="0 0 ${gW} ${H}">${parts.join('')}</svg>`
    return (
      <Box
        flexDirection="row"
        columnGap={1}
        alignItems="flex-start"
        overflow="hidden"
        key={`detail-${r.commit.hash}`}
      >
        <Box position="absolute" left={0} top={0}>
          {connectorSvg(els, connSvg, gW, H, isDesktop)}
        </Box>
        <Box width={graphBoxCols} flexShrink={0}><Text> </Text></Box>
        <Box
          width={cardW}
          flexShrink={0}
          flexDirection="column"
          borderStyle="single"
          borderColor="subtle"
          paddingX={1}
        >
          {dlines.map((ln, i) => (
            <Text key={`dl-${i}`} bold={ln.bold} dimColor={ln.dim} color={ln.color} wrap="wrap">
              {ln.text}
            </Text>
          ))}
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" key="root">
      <Box flexDirection="row" columnGap={2} alignItems="center" key="toolbar">
        <Button key="refresh" plain label="刷新" hotkey="r" onPress={onRefresh} />
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">{status}</Text>
        </Box>
      </Box>

      <Box flexDirection="column" key="list">
        {shown.length > 0 ? (
          <Box flexDirection="row" columnGap={1} alignItems="center" key="header">
            <Box width={graphCols} flexShrink={0}>
              <Text dimColor wrap="truncate-end">Graph</Text>
            </Box>
            <Box width={descW} flexShrink={0}>
              <Text dimColor wrap="truncate-end">Description</Text>
            </Box>
            {wide ? (
              <Box width={DATE_W} flexShrink={0}>
                <Text dimColor>Date</Text>
              </Box>
            ) : null}
            {wide ? (
              <Box width={AUTHOR_W} flexShrink={0}>
                <Text dimColor>Author</Text>
              </Box>
            ) : null}
            <Box width={HASH_W} flexShrink={0}>
              <Text dimColor>Commit</Text>
            </Box>
            <Box width={BTN_W} flexShrink={0}><Text> </Text></Box>
          </Box>
        ) : null}
        {shown.length === 0 ? (
          <Text dimColor>（没有提交记录）</Text>
        ) : (
          shown.map(r => {
            const c = r.commit
            const expanded = selected === c.hash
            return (
              <Box key={c.hash} flexDirection="column">
                <Box
                  flexDirection="row"
                  columnGap={1}
                  alignItems="center"
                  backgroundColor={expanded ? 'subtle' : undefined}
                  hover={{ backgroundColor: 'subtle' }}
                >
                  {graph(r, maxLane)}
                  <Box width={descW} flexShrink={0} overflow="hidden">
                    <Text wrap="truncate-end">
                      {(c.refs ? `[${c.refs}] ` : '') + c.subject}
                    </Text>
                  </Box>
                  {wide ? (
                    <Box width={DATE_W} flexShrink={0}>
                      <Text dimColor>{c.when}</Text>
                    </Box>
                  ) : null}
                  {wide ? (
                    <Box width={AUTHOR_W} flexShrink={0} overflow="hidden">
                      <Text dimColor wrap="truncate-end">{c.author}</Text>
                    </Box>
                  ) : null}
                  <Box flexDirection="row" alignItems="center" flexShrink={0}>
                    <Box width={HASH_W} flexShrink={0}>
                      <Text dimColor mono>{c.hash.slice(0, 7)}</Text>
                    </Box>
                    <Button
                      key={`pick-${c.hash}`}
                      plain
                      onPress={() => onPick(c.hash)}
                    >
                      <Text color="subtle" bold>{expanded ? '▼' : '▶'}</Text>
                    </Button>
                  </Box>
                </Box>
                {expanded ? detailView(r) : null}
              </Box>
            )
          })
        )}
      </Box>
      {!compact && hasMore ? (
        <Box key="more" marginTop={1} flexDirection="row" columnGap={2} alignItems="center">
          <Button key="load-more" plain label="加载更多 ↓" onPress={onLoadMore} />
          <Text dimColor>已加载 {shown.length} 条</Text>
        </Box>
      ) : !compact && shown.length > 0 ? (
        <Box key="end" marginTop={1}>
          <Text dimColor>— 已全部加载（{shown.length} 条）—</Text>
        </Box>
      ) : null}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'git-graph',
      description: '打开 / 聚焦 Git Graph 面板',
    })
    try {
      await $.ui.open({ id: PANE_ID, title: 'Git Graph', placement: 'widget' })
    } catch {
      // 另一个插件占用了同名 pane 等情况：不阻塞会话启动
    }
    void load($)
    void startWatch($)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    void load($)
    void ensureOpen($)
    return result
  }).catch(($, e, next) => (next.called ? next(e) : { drop: 'no' }))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    void load($)
    return result
  })

  on('command.run', { command: 'git-graph' }, async $ => {
    const opened = await $.ui.open({
      id: PANE_ID,
      title: 'Git Graph',
      placement: 'widget',
      focus: true,
      closeOnEscape: true,
    })
    await load($)
    if (!opened.isPlaced) {
      return { text: `git-graph：面板已注册但尚未显示（${opened.reason}）` }
    }
    return { text: `git-graph：面板已打开（${status}）` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const onRefresh = async () => { await load($) }
    const onPick = (hash: string) => {
      selected = selected === hash ? null : hash
      $.ui.invalidate('ui.render')
    }
    const onLoadMore = () => { void loadMore($) }

    if (e.surface === 'desktop') {
      const els = $.ui.resolve(e)
      return renderView(
        els,
        e,
        (r: Row, maxLane: number) => {
          const g = rowSvg(r, maxLane)
          const { Svg } = els
          return <Svg source={g.source} alt="" width={g.width} height={ROW_SVG_H} />
        },
        onRefresh,
        onPick,
        onLoadMore,
      )
    }

    const els = $.ui.resolve(e)
    return renderView(
      els,
      e,
      (r: Row, maxLane: number) => els.Text({ children: gutterText(r, maxLane), mono: true }),
      onRefresh,
      onPick,
      onLoadMore,
    )
  })
}
