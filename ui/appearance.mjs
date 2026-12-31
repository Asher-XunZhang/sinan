export const homes = ['工作简报', '协作现场', '快速委托', '工作收件箱']
export const navigation = ['完整侧栏', '图标侧栏', '底部浮栏', '紧凑侧栏']
export const colors = ['湖绿', '夜航', '宣纸', '钴蓝']
export const presets = ['潮汐', '北辰', '远山', '序列'].map((name, i) => ({
  name,
  palette: i,
  home: i,
  nav: i,
  mode: ['system', 'dark', 'light', 'light'][i],
  accent: ['#087d71', '#80ebd0', '#235a4d', '#395aea'][i],
  radius: [15, 15, 18, 10][i],
  quick: true,
  summary: false,
  usagePage: false,
  compact: i === 3,
  scene: i !== 3,
  motion: true,
  wallpaper: '',
}))
export const storageKey = 'sinan:appearance:1'
export const maxImage = 820000
const invalid = () => {
  throw Error('主题格式不正确，请选择司南导出的主题 JSON 文件。')
}
function valid(t) {
  if (
    !t ||
    Object.keys(t).length !== Object.keys(presets[0]).length ||
    ![t.palette, t.nav, t.home].every((x) => Number.isInteger(x) && x >= 0 && x <= 3) ||
    !Number.isInteger(t.radius) ||
    t.radius < 0 ||
    t.radius > 24 ||
    !['system', 'dark', 'light'].includes(t.mode) ||
    ![t.compact, t.scene, t.motion, t.quick, t.summary, t.usagePage].every((v) => typeof v === 'boolean') ||
    typeof t.name !== 'string' ||
    !t.name.trim() ||
    t.name.length > 36 ||
    /[\u0000-\u001f]/.test(t.name) ||
    typeof t.accent !== 'string' ||
    !/^#[0-9a-f]{6}$/i.test(t.accent) ||
    typeof t.wallpaper !== 'string' ||
    t.wallpaper.length > maxImage ||
    (t.wallpaper && !/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(t.wallpaper))
  )
    invalid()
  return { ...t, name: t.name.trim() }
}
export function readTheme(data) {
  if (data?.format !== 'sinan-theme' || data.version !== 1) invalid()
  return valid(data.theme)
}
export function encode(t) {
  return JSON.stringify({ format: 'sinan-theme', version: 1, theme: valid(t) }, null, 2)
}
export function restore() {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey))
    if (raw) {
      const saved = raw.saved.map(valid)
      return { current: valid(typeof raw.current === 'number' ? saved[raw.current] : raw.current), saved }
    }
  } catch {
    return { current: presets[0], saved: [], error: '无法读取上次的主题，暂时使用潮汐。' }
  }
  return { current: presets[0], saved: [] }
}
export function persist(current, saved) {
  const index = saved.indexOf(current)
  const value = JSON.stringify({ current: index < 0 ? valid(current) : index, saved: saved.map(valid) })
  try {
    localStorage.setItem(storageKey, value)
  } catch {
    throw Error('外观未保存。请检查本机存储空间，或移除壁纸后重试。')
  }
}
const luminance = (c) =>
  [1, 3, 5].reduce((sum, pos, i) => {
    const v = parseInt(c.slice(pos, pos + 2), 16) / 255
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  }, 0)
export function contrast(a, b) {
  const x = luminance(a) + 0.05,
    y = luminance(b) + 0.05
  return Math.max(x / y, y / x)
}
// Preserve the user's swatch. Resolve its readable variant again on a system appearance change.
export function accentFor(color, dark) {
  const target = dark ? 255 : 0
  const surface = dark ? '#283442' : '#e4e4e4'
  for (let i = 0; i <= 100; i++) {
    const hex =
      '#' +
      [1, 3, 5]
        .map((k) =>
          Math.round((parseInt(color.slice(k, k + 2), 16) * (100 - i) + target * i) / 100)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    if (contrast(hex, surface) >= 4.5) return hex
  }
}
