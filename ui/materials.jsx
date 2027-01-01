import React, { useMemo, useState, useRef, useEffect } from 'react'
import {
  BookOpen,
  History,
  MessagesSquare,
  Search,
  X,
  ChevronRight,
  ChevronLeft,
  Download,
  Upload,
  FolderOpen,
} from 'lucide-react'
import {
  materials,
  kinds,
  fields,
  shelf,
  materialLimit,
  previewMaterials,
  materialData,
  editRestriction,
  importCounts,
} from '../plugins/codex-council/lib/materials.mjs'
import { ConfirmButton, fmt } from './common'
import { DirectoryPicker } from './directory'
import { request, headers } from './request'
import './materials.css'

const sections = {
  book: ['岗位手册', BookOpen, '方法论与 Skill'],
  history: ['复盘记录', History, '心得、反馈与下次行动'],
  dialogue: ['角色对话', MessagesSquare, '项目对话与独立对话'],
}
const home = { section: '', group: '', kind: '', q: '', page: 1 }
const size = 8
const entryTitle = (r) =>
  r.kind === 'dialogue'
    ? r.title
    : r.kind === 'method'
      ? r.data.when
      : r.kind === 'history'
        ? r.data.lesson || r.data.feedback
        : r.title + ' · 方法论'
const status = (r) =>
  r.copy
    ? '导入副本'
    : r.kind === 'method'
      ? r.ref.record.disabled
        ? '已停用'
        : r.ref.record.replacedBy
          ? '已替换'
          : r.ref.record.candidate
            ? '试用中'
            : ''
      : ''
const summary = (r) =>
  [
    r.group,
    kinds[r.kind],
    r.kind !== 'dialogue' && r.title,
    r.version && 'v' + r.version,
    status(r),
    r.at && fmt(r.at),
  ]
    .filter(Boolean)
    .join(' · ')
const match = (r, q) =>
  [summary(r), r.title, ...Object.values(r.data)].some((v) => v.toLocaleLowerCase().includes(q))
function resultTitle(r, q) {
  const title = entryTitle(r) || r.title
  if (!q) return title
  const value = [title, ...Object.values(r.data)].find((v) => v.toLocaleLowerCase().includes(q))
  if (!value) return title
  const i = value.toLocaleLowerCase().indexOf(q)
  return (
    <>
      {i > 15 ? '…' : ''}
      {value.slice(Math.max(0, i - 15), i)}
      <mark>{value.slice(i, i + q.length)}</mark>
      {value.slice(i + q.length, i + q.length + 80)}
    </>
  )
}
function groupBy(rows, by) {
  const groups = new Map()
  for (const row of rows) {
    const key = by(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return groups
}
function Line({ Icon, title, info, count, click }) {
  return (
    <button className="mat-line" onClick={click}>
      {Icon && (
        <span className="mat-icon">
          <Icon size={19} />
        </span>
      )}
      <span className="mat-text">
        <strong>{title}</strong>
        <small>{info}</small>
      </span>
      {count != null && <span className="mat-count">{count}</span>}
      <ChevronRight size={15} />
    </button>
  )
}
function Pages({ page, total, go }) {
  if (total <= 1) return null
  return (
    <div className="mat-pages">
      <button className="btn" aria-label="上一页" disabled={page === 1} onClick={() => go(page - 1)}>
        <ChevronLeft size={16} />
      </button>
      <label>
        第{' '}
        <select aria-label="跳到第几页" value={page} onChange={(e) => go(Number(e.target.value))}>
          {Array.from({ length: total }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>{' '}
        页，共 {total} 页
      </label>
      <button className="btn" aria-label="下一页" disabled={page === total} onClick={() => go(page + 1)}>
        <ChevronRight size={16} />
      </button>
    </div>
  )
}
const note = {
  method: '修改后重新试用，不沿用原来的验证结果和跨项目授权。',
  methodology: '保存为新版本，沿用原有范围和适用条件。',
  history: '只整理这条复盘的存档，保留原始执行证据。',
  dialogue: '编辑只整理文字存档。删除会移除司南中的这组对话，不影响历史任务报告或 Agent 原始会话。',
}
function Details({ row, frame, set, run, busy, save, notify, back }) {
  const { draft, original } = frame
  if (!row)
    return (
      <button className="textlink" onClick={() => back()}>
        这条资料已被移除，返回列表
      </button>
    )
  const restriction = editRestriction(row)
  const edit = !!draft,
    source = original || row
  async function apply(op) {
    if (
      !(await save({
        section: 'materials',
        op,
        before: materialData(source),
        version: source.version,
        key: source.key,
        data: draft,
        confirm: op === 'delete',
      }))
    )
      return
    if (op === 'delete' || (row.kind === 'method' && !row.copy)) back()
    else set({ key: row.key })
    notify(op === 'delete' ? '已删除资料' : '已保存修改')
  }
  return (
    <>
      <div className="mat-flex">
        <h3>
          {row.group} · {kinds[row.kind]}
        </h3>
        {edit ? (
          <>
            <button className="btn" disabled={busy} onClick={() => set({ key: row.key })}>
              取消
            </button>
            <button
              className="btn primary"
              disabled={busy || JSON.stringify(draft) === JSON.stringify(original.data)}
              onClick={() => run(() => apply('edit'))}
            >
              保存
            </button>
          </>
        ) : (
          <>
            <button
              className="btn"
              title={restriction}
              disabled={!!restriction}
              onClick={() => set({ key: row.key, original: row, draft: row.data })}
            >
              编辑
            </button>
            <button className="btn" onClick={() => set({ key: row.key, exporting: true })}>
              导出
            </button>
          </>
        )}
      </div>
      <div className="mat-caption">
        {[row.title, status(row), row.version && 'v' + row.version, row.at && fmt(row.at)]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {Object.entries(fields[source.kind]).map(([key, name]) =>
        edit ? (
          <label className="mat-field" key={key}>
            {name}
            <textarea
              rows={key === 'text' ? 10 : 3}
              value={draft[key]}
              maxLength={
                row.copy
                  ? undefined
                  : row.kind === 'method'
                    ? 280
                    : row.kind === 'methodology'
                      ? 800
                      : undefined
              }
              onChange={(e) => set({ ...frame, draft: { ...draft, [key]: e.target.value } })}
            />
          </label>
        ) : (
          row.data[key] && (
            <div className="mat-body" key={key}>
              <b>{name}</b>
              <div>{row.data[key]}</div>
            </div>
          )
        ),
      )}
      <p>{row.copy ? '这是一份独立存档，不参与岗位学习或任务执行。' : restriction || note[row.kind]}</p>
      {!edit && (
        <ConfirmButton
          className="textlink history-delete"
          disabled={busy}
          question="删除后无法撤销。"
          onConfirm={() => run(() => apply('delete'))}
        >
          删除
        </ConfirmButton>
      )}
    </>
  )
}
const countsByKind = (rows) =>
  [...groupBy(rows, (r) => r.kind)].map(([k, v]) => kinds[k] + ' ' + v.length + ' 项').join(' · ')
function Deletion({ picked, back, run, busy, save, notify, finish }) {
  return (
    <>
      <h3>删除选中的 {picked.length} 项资料？</h3>
      <div className="mat-stats">{countsByKind(picked)}</div>
      <p>包括其他分页中已勾选的资料。删除后无法撤销。历史任务报告和 Agent 原始会话会保留。</p>
      <div className="mat-confirm">
        {picked.map((r) => (
          <div key={r.key}>
            <b>{r.group}</b> · {entryTitle(r) || r.title}
          </div>
        ))}
      </div>
      <div className="mat-actions">
        <button className="btn" disabled={busy} onClick={() => back()}>
          取消
        </button>
        <button
          className="btn destructive"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const entries = picked.map((row) => ({
                key: row.key,
                version: row.version,
                before: materialData(row),
              }))
              if (await save({ section: 'materials', op: 'delete', confirm: true, entries })) {
                finish()
                notify('已删除 ' + picked.length + ' 项资料')
              }
            })
          }
        >
          确认删除
        </button>
      </div>
    </>
  )
}
function Transfer({ frame, list, back, run, busy, save, notify, revision }) {
  const [keep, choose] = useState(false),
    [dir, setDirectory] = useState(''),
    [picker, pick] = useState(false)
  if (frame.bundle) {
    const { counts, bundle } = frame,
      n = counts.new + (keep ? counts.conflict : 0)
    return (
      <>
        <h3>预览导入 · {bundle.items.length} 项</h3>
        <p>{frame.file}</p>
        <div className="mat-stats">
          新增 {counts.new} 项 · 重复 {counts.duplicate} 项 · 冲突 {counts.conflict} 项
        </div>
        <p>重复项自动跳过。导入的资料单独保存，可查阅和编辑，不覆盖岗位手册、复盘证据或原对话。</p>
        {counts.conflict > 0 && (
          <label>
            <input type="checkbox" checked={keep} onChange={(e) => choose(e.target.checked)} />{' '}
            保留冲突项为独立副本
          </label>
        )}
        <div className="mat-actions">
          <button className="btn" disabled={busy} onClick={back}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!n || busy}
            onClick={() =>
              run(async () => {
                if (
                  await save({
                    section: 'materials',
                    op: 'import',
                    bundle,
                    keep,
                    counts,
                    revision: frame.revision,
                  })
                ) {
                  back(true)
                  notify('已导入 ' + n + ' 项资料')
                }
              })
            }
          >
            导入 {n} 项
          </button>
        </div>
      </>
    )
  }
  return (
    <>
      <h3>导出资料 · {list.length} 项</h3>
      <p>
        {frame.key
          ? '仅导出这条资料。'
          : frame.batch
            ? '仅导出已勾选的资料。'
            : '导出当前范围内所有分页的结果。'}
        文件包含正文，请妥善保管。
      </p>
      <div className="mat-stats">{countsByKind(list)}</div>
      <label className="mat-field">
        保存目录
        <input
          value={dir}
          placeholder="默认保存到下载文件夹"
          onChange={(e) => setDirectory(e.target.value)}
        />
      </label>
      <div className="mat-flex mat-actions">
        <button className="textlink" onClick={() => pick(true)}>
          <FolderOpen size={16} /> 选择目录
        </button>
        <button className="btn" onClick={back} disabled={busy}>
          取消
        </button>
        <button
          className="btn primary"
          disabled={busy || !list.length}
          onClick={() =>
            run(async () => {
              const response = await request('/api/export', {
                method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  org: frame.org,
                  output: 'materials',
                  keys: list.map((r) => r.key),
                  directory: dir.trim(),
                }),
              })
              const result = await response.json()
              if (!response.ok) throw Error(result.error)
              back()
              notify('已导出至 ' + result.path)
            })
          }
        >
          导出 JSON
        </button>
      </div>
      {picker && (
        <DirectoryPicker
          exporting
          initial={dir}
          close={() => pick(false)}
          select={({ path }) => {
            setDirectory(path)
            pick(false)
          }}
        />
      )}
    </>
  )
}
export function Materials({ o, state, config, save, notify }) {
  const [view, setView] = useState(home),
    [frame, set] = useState({}),
    [busy, wait] = useState(false)
  const [selection, select] = useState(null)
  const picked = selection ? [...selection.values()] : []
  const upload = useRef(),
    root = useRef()
  const { section, group, kind } = view,
    q = view.q.trim().toLocaleLowerCase()
  const all = useMemo(
    () => materials(o, state.projects, state.jobs).sort((a, b) => (b.at || 0) - (a.at || 0)),
    [o, state.projects, state.jobs],
  )
  const scoped = all.filter(
    (r) =>
      (!section || shelf(r.kind) === section) &&
      (!group || r.group === group) &&
      (!kind || r.kind === kind),
  )
  const list = q ? scoped.filter((r) => match(r, q)) : scoped
  const selected = frame.key && all.find((r) => r.key === frame.key)
  const start = !selection && !section && !q,
    groups = !selection && section && !group && !q ? [...groupBy(list, (r) => r.group)] : null
  const total = Math.ceil((groups || list).length / size),
    page = Math.max(1, Math.min(view.page, total))
  const slice = (items) => items.slice((page - 1) * size, page * size)
  const current = slice(list)
  const pageAll = current.length > 0 && current.every((r) => selection?.has(r.key))
  function mark(rows, checked) {
    const next = new Map(selection)
    for (const r of rows) {
      if (checked) next.set(r.key, r)
      else next.delete(r.key)
    }
    select(next)
  }
  function go(change) {
    setView({ ...view, page: 1, ...change })
  }
  function back(reset) {
    if (reset === true) {
      setView(home)
      select(null)
    }
    set(reset !== true && frame.exporting && frame.key ? { key: frame.key } : {})
  }
  useEffect(() => {
    root.current.parentElement.scrollTop = 0
  }, [view, frame.key, frame.exporting, frame.bundle, !!frame.draft])
  async function run(fn) {
    if (busy) return
    wait(true)
    try {
      await fn()
    } catch (e) {
      notify(e.message || '操作失败，请稍后再试。')
    } finally {
      wait(false)
    }
  }
  function readFile(e) {
    const files = Array.from(e.target.files)
    e.target.value = ''
    if (!files.length) return
    run(async () => {
      if (files.reduce((total, file) => total + file.size, 0) > materialLimit)
        throw Error('每批资料总计不能超过 16 MB。')
      const bundle = { format: 'sinan.materials', version: 1, items: [] }
      for (const file of files) {
        let part
        try {
          part = JSON.parse(await file.text())
        } catch {
          throw Error(file.name + ' 无法读取，请选择资料 JSON 文件。')
        }
        try {
          previewMaterials(part, [])
        } catch (e) {
          throw Error(file.name + ' · ' + e.message)
        }
        bundle.items.push(...part.items)
      }
      set({
        bundle,
        file:
          files.length > 1
            ? files.length + ' 个文件 · ' + files.map((f) => f.name).join('、')
            : files[0].name,
        counts: importCounts(previewMaterials(bundle, all)),
        revision: config.revision,
      })
    })
  }
  const label = group || (section ? sections[section][0] : '全部资料')
  const canExport = list.length > 0 && !busy
  return (
    <section className="materials" ref={root}>
      {frame.deleting ? (
        <Deletion
          {...{ picked, back, run, busy, save, notify }}
          finish={() => {
            back()
            select(null)
          }}
        />
      ) : frame.bundle || frame.exporting ? (
        <Transfer
          frame={{ ...frame, org: o.id }}
          list={frame.key ? (selected ? [selected] : []) : frame.batch ? picked : list}
          {...{ back, run, busy, save, notify }}
        />
      ) : frame.key ? (
        <>
          {!frame.draft && (
            <button className="textlink" onClick={() => back()}>
              <ChevronLeft size={16} /> 返回{q ? '搜索结果' : label}
            </button>
          )}
          <Details {...{ row: selected, frame, set, run, busy, save, notify, back }} />
        </>
      ) : (
        <>
          <div className="mat-flex">
            <h3>
              保存的资料 <small>{o.name}</small>
            </h3>
            {selection ? (
              <>
                <button className="btn" onClick={() => select(null)}>
                  取消选择
                </button>
                <button
                  className="btn"
                  disabled={!picked.length}
                  onClick={() => set({ exporting: true, batch: true })}
                >
                  导出选中
                </button>
                <button className="btn" disabled={!picked.length} onClick={() => set({ deleting: true })}>
                  删除选中
                </button>
              </>
            ) : (
              <>
                {' '}
                <input
                  type="file"
                  multiple
                  aria-label="选择资料文件"
                  accept=".json,application/json"
                  hidden
                  ref={upload}
                  onChange={readFile}
                />
                <button className="btn" disabled={busy} onClick={() => upload.current.click()}>
                  <Upload size={15} />
                  导入
                </button>
                <button
                  className="btn"
                  title={'导出当前范围内全部 ' + list.length + ' 项资料'}
                  disabled={!canExport}
                  onClick={() => set({ exporting: true })}
                >
                  <Download size={15} />
                  导出
                </button>
              </>
            )}
          </div>
          <div className="mat-search">
            <Search size={17} />
            <input
              aria-label="搜索资料"
              placeholder={section ? '在「' + label + '」中搜索' : '搜索岗位、项目或正文'}
              value={view.q}
              onChange={(e) => go({ q: e.target.value })}
            />
            {view.q && (
              <button aria-label="清空搜索" onClick={() => go({ q: '' })}>
                <X size={16} />
              </button>
            )}
          </div>
          <div className="mat-path">
            {section && (
              <>
                <button onClick={() => setView(home)}>全部资料</button>
                <ChevronRight size={14} />
                {group && (
                  <>
                    <button onClick={() => go({ ...home, section, page: view.fromPage || 1 })}>
                      {sections[section][0]}
                    </button>
                    <ChevronRight size={14} />
                  </>
                )}
                <strong>{label}</strong>
              </>
            )}
            {!section && <strong>{q ? '搜索结果' : '全部资料'}</strong>}
            <span aria-live="polite">共 {list.length} 项</span>
            {!selection && list.length > 0 && (
              <button
                className="textlink"
                onClick={() => {
                  select(new Map())
                  if (groups) go({ page: 1 })
                }}
              >
                批量选择
              </button>
            )}
          </div>
          {section === 'book' && group && (
            <div className="mat-types">
              {['', 'methodology', 'method'].map((k) => (
                <button key={k} aria-pressed={k === kind} onClick={() => go({ kind: k })}>
                  {kinds[k] || '全部'}
                </button>
              ))}
            </div>
          )}
          {selection && (
            <div className="mat-batch">
              <label>
                <input
                  type="checkbox"
                  checked={pageAll}
                  disabled={!current.length}
                  onChange={(e) => mark(current, e.target.checked)}
                />{' '}
                本页全选
              </label>
              <button className="textlink" disabled={!list.length} onClick={() => mark(list, true)}>
                全选当前结果（{list.length}）
              </button>
              <b aria-live="polite">已选 {picked.length} 项</b>
              <button className="textlink" disabled={!picked.length} onClick={() => select(new Map())}>
                清空选择
              </button>
            </div>
          )}
          <div className="mat-list">
            {start
              ? Object.entries(sections).map(([key, [title, Icon, info]]) => {
                  const rows = list.filter((r) => shelf(r.kind) === key)
                  const count = new Set(rows.map((r) => r.group)).size
                  return (
                    <Line
                      key={key}
                      Icon={Icon}
                      title={title}
                      info={info + (count ? ' · ' + count + (key === 'dialogue' ? ' 组' : ' 个岗位') : '')}
                      count={rows.length}
                      click={() => go({ section: key })}
                    />
                  )
                })
              : groups
                ? slice(groups).map(([name, rows]) => (
                    <Line
                      key={name}
                      title={name}
                      info={
                        section === 'book'
                          ? ['methodology', 'method']
                              .map((k) => [k, rows.filter((r) => r.kind === k).length])
                              .filter((x) => x[1])
                              .map(([k, n]) => n + ' 项 ' + kinds[k])
                              .join(' · ')
                          : rows[0].at
                            ? '最近更新于 ' + fmt(rows[0].at)
                            : rows[0].title
                      }
                      count={rows.length}
                      click={() => go({ group: name, fromPage: page })}
                    />
                  ))
                : selection
                  ? current.map((r) => (
                      <label className="mat-line" key={r.key}>
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + entryTitle(r)}
                          checked={selection.has(r.key)}
                          onChange={(e) => mark([r], e.target.checked)}
                        />
                        <span className="mat-text">
                          <strong>{resultTitle(r, q)}</strong>
                          <small>{summary(r)}</small>
                        </span>
                      </label>
                    ))
                  : current.map((r) => (
                      <Line
                        key={r.key}
                        title={resultTitle(r, q)}
                        info={summary(r)}
                        click={() => set({ key: r.key })}
                      />
                    ))}
          </div>
          {!start && !list.length && (
            <p>
              {q ? '没有匹配的资料。' : '这里还没有资料。'}
              {q && (
                <button className="textlink" onClick={() => go({ q: '' })}>
                  清空搜索
                </button>
              )}
            </p>
          )}
          {!start && <Pages page={page} total={total} go={(n) => go({ page: n })} />}
        </>
      )}
    </section>
  )
}
