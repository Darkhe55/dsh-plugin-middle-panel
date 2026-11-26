import { registerVendorRoute, listVendorFiles, resolveVendorPath, vendorRoots } from '../vendor-route.js'

let failures = 0
const check = (ok, label, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || !detail ? '' : ' → ' + detail))
  if (!ok) failures += 1
}

// —— 文件枚举 ——
const files = listVendorFiles()
check(files.includes('pdf.min.mjs'), '枚举到主模块')
check(files.includes('pdf.worker.min.mjs'), '枚举到 worker')
check(files.some((name) => name.startsWith('cmaps/')), '枚举到 cmaps')
check(files.some((name) => name.startsWith('standard_fonts/')), '枚举到字体')
check(files.length > 150, '文件数合理', String(files.length))

const katexFiles = listVendorFiles('katex')
check(katexFiles.includes('katex.mjs'), '枚举到 KaTeX 模块')
check(katexFiles.includes('katex.min.css'), '枚举到 KaTeX 样式')
check(katexFiles.filter((name) => name.startsWith('fonts/') && name.endsWith('.woff2')).length >= 10, '枚举到 KaTeX 字体')
check(vendorRoots.map((entry) => entry.name).join(',') === 'pdfjs,katex', '两个根目录都在清单里')

// —— 每个文件一条精确路由 ——
const registered = []
const ctx = {
  effect: (fn) => fn(),
  webServer: {
    register: (route) => {
      registered.push(route.path)
      return () => {}
    },
  },
}
registerVendorRoute(ctx, () => ({ 'access-control-allow-origin': '*' }))
check(registered.length === files.length + katexFiles.length + 1, '每个文件 + 查询兜底各一条', String(registered.length))
check(registered.includes('/dsh-canvas/vendor/pdfjs/pdf.min.mjs'), '主模块有精确路径')
check(registered.includes('/dsh-canvas/vendor/pdfjs/cmaps/UniGB-UCS2-H.bcmap'), '中文 cmap 有精确路径')
check(registered.includes('/dsh-canvas/vendor/katex/katex.mjs'), 'KaTeX 模块有精确路径')
check(registered.includes('/dsh-canvas/vendor/katex/fonts/KaTeX_Main-Regular.woff2'), 'KaTeX 字体有精确路径')
check(registered.includes('/dsh-canvas/vendor'), '查询兜底已注册')
check(
  registered.every((item) => !item.includes('*') || item === '/dsh-canvas/vendor/pdfjs/*'),
  '不再依赖通配',
)

// —— 单条路由真的能出字节 ——
const handlerOf = (routePath) => {
  let found = null
  registerVendorRoute(
    {
      effect: (fn) => fn(),
      webServer: { register: (route) => (route.path === routePath ? (found = route.handler) : null) },
    },
    () => ({ 'access-control-allow-origin': '*' }),
  )
  return found
}

const run = async (handler, url) => {
  const out = {}
  const response = {
    writeHead: (status, headers) => {
      out.status = status
      out.headers = headers || {}
    },
    end: (body) => {
      out.body = body
    },
  }
  const request = {
    method: 'GET',
    url,
    headers: { get: (name) => ({ origin: 'http://127.0.0.1:7367', host: '127.0.0.1:7367' })[name] || null },
  }
  await handler(request, response)
  return out
}

const main = await run(handlerOf('/dsh-canvas/vendor/pdfjs/pdf.min.mjs'), '/dsh-canvas/vendor/pdfjs/pdf.min.mjs')
check(main.status === 200, '精确路由 200', String(main.status))
check(String(main.headers['content-type']).includes('text/javascript'), 'MIME 正确', main.headers['content-type'])
check(main.body && main.body.length > 400000, '返回真实字节', String(main.body && main.body.length))

const cmap = await run(handlerOf('/dsh-canvas/vendor/pdfjs/cmaps/UniGB-UCS2-H.bcmap'), '/dsh-canvas/vendor/pdfjs/cmaps/UniGB-UCS2-H.bcmap')
check(cmap.status === 200, '中文 cmap 可取', String(cmap.status))

const queried = await run(handlerOf('/dsh-canvas/vendor'), '/dsh-canvas/vendor?f=pdf.worker.min.mjs')
check(queried.status === 200 && queried.body.length > 1000000, '查询兜底可取 worker', String(queried.status))

// KaTeX 走自己的前缀；字体是二进制，MIME 与缓存头都要对
const katex = await run(handlerOf('/dsh-canvas/vendor/katex/katex.mjs'), '/dsh-canvas/vendor/katex/katex.mjs')
check(katex.status === 200 && katex.body.length > 600000, 'KaTeX 模块可取', String(katex.status) + '/' + String(katex.body && katex.body.length))
check(/immutable/.test(String(katex.headers['cache-control'])), 'KaTeX 模块允许强缓存', String(katex.headers['cache-control']))

const css = await run(handlerOf('/dsh-canvas/vendor/katex/katex.min.css'), '/dsh-canvas/vendor/katex/katex.min.css')
check(String(css.headers['content-type']).startsWith('text/css'), '样式 MIME 正确', String(css.headers['content-type']))

const font = await run(
  handlerOf('/dsh-canvas/vendor/katex/fonts/KaTeX_Main-Regular.woff2'),
  '/dsh-canvas/vendor/katex/fonts/KaTeX_Main-Regular.woff2',
)
check(String(font.headers['content-type']) === 'font/woff2', '字体 MIME 正确', String(font.headers['content-type']))
check(font.body && font.body.length > 1000, '字体返回真实字节', String(font.body && font.body.length))

const katexQueried = await run(handlerOf('/dsh-canvas/vendor'), '/dsh-canvas/vendor?f=katex/katex.mjs')
check(katexQueried.status === 200 && katexQueried.body.length > 600000, '查询兜底能取 KaTeX（带根名）', String(katexQueried.status))

// —— 安全 ——
check(resolveVendorPath('../../index.js') === null, '拒绝向上穿越')
check(resolveVendorPath('cmaps/../pdf.min.mjs') !== null, '允许目录内相对路径')
check(resolveVendorPath('') === null, '空路径拒绝')
check(resolveVendorPath('katex.mjs', 'katex') !== null, 'KaTeX 根内可取')
check(resolveVendorPath('../vendor-route.js', 'katex') === null, 'KaTeX 根不能越界')
check(resolveVendorPath('katex.mjs', 'nope') === null, '未知根拒绝')

if (failures) {
  console.log('失败 ' + failures + ' 项')
  process.exit(1)
}
