import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Palette, Check, ImagePlus, RotateCcw, Download, Upload, Trash2, X } from 'lucide-react'
import {
  accentFor,
  colors,
  homes,
  navigation,
  presets,
  restore,
  persist,
  readTheme,
  encode,
  maxImage,
  storageKey,
} from './appearance.mjs'
import { IconBtn } from './common'

export function useAppearance() {
  const [library, set] = useState(restore)
  const [draft, preview] = useState(null)
  const [system, dark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const t = draft || library.current
  const night = t.mode === 'system' ? system : t.mode === 'dark'
  const color = accentFor(t.accent, night)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => dark(media.matches)
    const sync = (e) => {
      if (e.key === storageKey) set(restore())
    }
    media.addEventListener('change', update)
    window.addEventListener('storage', sync)
    return () => {
      media.removeEventListener('change', update)
      window.removeEventListener('storage', sync)
    }
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    Object.assign(root.dataset, {
      scheme: night ? 'dark' : 'light',
      palette: t.palette,
      compact: t.compact,
      motion: t.motion,
      wall: !!t.wallpaper,
    })
    root.style.colorScheme = root.dataset.scheme
    root.style.setProperty('--accent', color)
    root.style.setProperty('--round', t.radius + 'px')
    root.style.setProperty('--wall', t.wallpaper ? 'url("' + t.wallpaper + '")' : 'none')
  }, [night, t, color])
  const apply = (current, saved) => {
    persist(current, saved)
    set({ current, saved })
    preview(null)
  }
  const editor = draft && <Editor {...{ t, color, preview, library, apply }} />
  return {
    t,
    scheme: night ? 'dark' : 'light',
    editor,
    button: (
      <IconBtn title="外观与主题" onClick={() => preview(library.current)}>
        <Palette />
      </IconBtn>
    ),
  }
}

// Decode local raster images, discard metadata and bound both dimensions and storage.
async function wallpaper(file) {
  if (file.size > 12 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw Error('请选择 12 MB 以内的 JPG、PNG 或 WebP 图片。')
  let bmp
  try {
    bmp = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height))
    canvas.width = Math.max(1, Math.round(bmp.width * scale))
    canvas.height = Math.max(1, Math.round(bmp.height * scale))
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    for (const q of [0.85, 0.7, 0.52, 0.35]) {
      const src = canvas.toDataURL('image/webp', q)
      if (src.length <= maxImage && src.startsWith('data:image/webp;')) return src
    }
  } catch {
    throw Error('图片无法读取，请更换文件。')
  } finally {
    bmp?.close()
  }
  throw Error('壁纸压缩后仍然过大，请先缩小图片。')
}
function Choice({ label, items, value, change }) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => change(+e.target.value)}>
        {items.map((v, i) => (
          <option key={v} value={i}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
}
function Editor({ t, preview, color, library, apply }) {
  const ref = useRef(),
    picture = useRef(),
    file = useRef()
  const [name, rename] = useState(library.saved.find((x) => x.name === t.name)?.name || '')
  const [error, fail] = useState(library.error || '')
  const [busy, wait] = useState(false)
  const [deleting, remove] = useState('')
  const [saved, change] = useState(library.saved)
  const close = () => preview(null)
  useLayoutEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  function patch(p) {
    preview({ ...t, ...p })
    fail('')
    remove('')
  }
  // Built-in palettes change the workspace without changing how a user checks usage.
  // Named themes and imports restore the entire saved workspace.
  function builtin(x) {
    return { ...x, quick: t.quick, summary: t.summary, usagePage: t.usagePage }
  }
  function load(item, custom = false) {
    preview(item)
    rename(custom ? item.name : '')
    fail('')
    remove('')
  }
  async function read(e, isTheme) {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    wait(true)
    fail('')
    try {
      if (isTheme) {
        if (f.size > maxImage + 4096) throw Error('主题文件过大。')
        const data = readTheme(JSON.parse(await f.text()))
        if (data.wallpaper) {
          const image = new Image()
          image.src = data.wallpaper
          await image.decode()
          if (Math.max(image.naturalWidth, image.naturalHeight) > 2048) throw Error('壁纸尺寸过大。')
        }
        if (ref.current) load({ ...data, name: unique(data.name) }, true)
      } else {
        const src = await wallpaper(f)
        if (ref.current) patch({ wallpaper: src })
      }
    } catch (err) {
      fail(isTheme ? '导入失败，请检查主题格式和壁纸。' : err.message)
    } finally {
      wait(false)
    }
  }
  function unique(base) {
    let candidate = base
    for (let i = 2; [...presets, ...saved].some((x) => x.name === candidate); i++)
      candidate = base.slice(0, 29) + ' ' + i
    return candidate
  }
  function exportTheme() {
    const a = document.createElement('a')
    const blob = new Blob([encode({ ...t, name: name.trim() || t.name })], { type: 'application/json' })
    a.href = URL.createObjectURL(blob)
    a.download = 'sinan-theme.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  }
  const existing = saved.find((x) => x.name === name.trim())
  function submit(save) {
    try {
      const title = name.trim() || unique('我的主题')
      if (save && presets.some((x) => x.name === title)) throw Error('这个名称属于内置主题，请换一个名称。')
      const result = save ? { ...t, name: title } : t
      apply(result, save ? [result, ...saved.filter((x) => x !== existing)] : saved)
    } catch (err) {
      fail(err.message)
    }
  }
  const modes = ['system', 'light', 'dark']
  return (
    <dialog
      ref={ref}
      className="appearance"
      aria-labelledby="appearance-label"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="studio">
        <div className="between">
          <h2 id="appearance-label">外观与主题</h2>
          <IconBtn title="取消预览" onClick={close}>
            <X />
          </IconBtn>
        </div>
        <fieldset disabled={busy}>
          <div className="swatches">
            {presets.map((x, i) => (
              <button
                key={x.name}
                aria-pressed={Object.entries(builtin(x)).every(([k, v]) => t[k] === v)}
                onClick={() => load(builtin(x))}
              >
                <i data-art={i} />
                {x.name}
              </button>
            ))}
          </div>
          {!!saved.length && (
            <section>
              <h3>我的主题</h3>
              {saved.map((x) => (
                <div className="my-theme" key={x.name}>
                  <button onClick={() => load(x, true)}>
                    <i style={{ background: x.accent }} />
                    {x.name}
                  </button>
                  {deleting === x.name ? (
                    <button
                      className="textlink"
                      onClick={() => {
                        change(saved.filter((y) => y !== x))
                        if (t.name === x.name) load(presets[0])
                        remove('')
                      }}
                    >
                      确认删除
                    </button>
                  ) : (
                    <IconBtn title={'删除主题 ' + x.name} onClick={() => remove(x.name)}>
                      <Trash2 />
                    </IconBtn>
                  )}
                </div>
              ))}
            </section>
          )}
          <section>
            <h3>自定义</h3>
            <div className="theme-fields">
              <Choice
                label="基础配色"
                items={colors}
                value={t.palette}
                change={(palette) => patch({ palette })}
              />
              <Choice
                label="显示模式"
                items={['跟随系统', '浅色', '深色']}
                value={modes.indexOf(t.mode)}
                change={(i) => patch({ mode: modes[i] })}
              />
              <Choice label="默认首页" items={homes} value={t.home} change={(home) => patch({ home })} />
              <Choice label="导航方式" items={navigation} value={t.nav} change={(nav) => patch({ nav })} />
            </div>
            <div className="accents">
              强调色
              {['#087d71', '#80ebd0', '#235a4d', '#395aea', '#8549cc', '#d65d36'].map((v) => (
                <button
                  key={v}
                  aria-pressed={t.accent === v}
                  aria-label={'选择 ' + v}
                  style={{ background: v }}
                  onClick={() => patch({ accent: v })}
                />
              ))}
              <input
                aria-label="自选强调色"
                type="color"
                value={t.accent}
                onChange={(e) => patch({ accent: e.target.value })}
              />
            </div>
            {color !== t.accent && <small>已自动调整明暗，保证文字清晰。原色保留在主题中。</small>}
            <label className="curvature">
              圆角
              <input
                aria-label="圆角"
                type="range"
                min="0"
                max="24"
                value={t.radius}
                onChange={(e) => patch({ radius: +e.target.value })}
              />
              <output>{t.radius} px</output>
            </label>
            <div className="theme-flags">
              {[
                ['compact', '紧凑间距'],
                ['scene', '首页插画'],
                ['motion', '动画'],
              ].map(([k, v]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={t[k]}
                    onChange={(e) => patch({ [k]: e.target.checked })}
                  />
                  {v}
                </label>
              ))}
            </div>
            {t.motion && matchMedia('(prefers-reduced-motion: reduce)').matches && (
              <small>系统已开启减少动态效果。</small>
            )}
            <div className="theme-files">
              <input
                type="file"
                hidden
                aria-label="选择壁纸文件"
                ref={picture}
                accept="image/png,image/webp,image/jpeg"
                onChange={(e) => read(e, false)}
              />
              <button className="btn" onClick={() => picture.current.click()}>
                <ImagePlus />
                {t.wallpaper ? '更换壁纸' : '选择壁纸'}
              </button>
              {t.wallpaper && (
                <>
                  <img src={t.wallpaper} alt="壁纸预览" />
                  <button className="textlink" onClick={() => patch({ wallpaper: '' })}>
                    移除壁纸
                  </button>
                </>
              )}
            </div>
          </section>
          <section>
            <h3>用量与预算</h3>
            <div className="theme-flags">
              {[
                ['quick', '顶部速览'],
                ['summary', '首页摘要'],
              ].map(([k, v]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={t[k]}
                    onChange={(e) => patch({ [k]: e.target.checked })}
                  />
                  {v}
                </label>
              ))}
            </div>
            <div className="theme-fields">
              <Choice
                label="用量明细"
                items={['右侧抽屉', '独立用量页']}
                value={+t.usagePage}
                change={(i) => patch({ usagePage: !!i })}
              />
            </div>
            <small>
              {t.quick ? '点顶部用量图标先看近七天趋势。' : '点顶部用量图标直接打开明细。'}
              {t.usagePage ? '导航中也会显示用量页。' : ''}
            </small>
          </section>
          <section>
            <div className="between">
              <h3>主题文件</h3>
              <input
                type="file"
                hidden
                aria-label="选择主题文件"
                ref={file}
                accept=".json,application/json"
                onChange={(e) => read(e, true)}
              />
              <button className="textlink" onClick={() => file.current.click()}>
                <Upload />
                导入
              </button>
              <button className="textlink" onClick={exportTheme}>
                <Download />
                导出
              </button>
            </div>
            <small>{t.wallpaper ? '导出的文件包含壁纸。' : ''}外观只保存在本机，导入后可预览再保存。</small>
            <input
              className="theme-name"
              aria-label="主题名称"
              placeholder="命名后保存到我的主题"
              maxLength={36}
              value={name}
              onChange={(e) => {
                rename(e.target.value)
                fail('')
              }}
            />
          </section>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="theme-actions">
          <IconBtn title="恢复默认" onClick={() => load(presets[0])}>
            <RotateCcw />
          </IconBtn>
          <button className="textlink" onClick={close}>
            取消
          </button>
          <button className="btn" disabled={busy} onClick={() => submit(true)}>
            {existing ? '更新主题' : '保存主题'}
          </button>
          <button className="btn primary" disabled={busy} onClick={() => submit(false)}>
            <Check />
            应用
          </button>
        </div>
      </div>
    </dialog>
  )
}
