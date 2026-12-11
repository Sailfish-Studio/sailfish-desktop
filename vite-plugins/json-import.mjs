/**
 * dev 模式下的 JSON 导入支持。
 *
 * @why Vite 8 的 json 插件只注册在 build 侧（交给 Rolldown 内置实现），dev 侧的
 * transform 链里没有任何插件认领 .json，请求会一路走到 vite:oxc，然后被当成
 * JavaScript 解析，报 [PARSE_ERROR] Expected a semicolon —— 症状是 500 + 白屏，
 * 而且报错指向 json 文件本身，看不出是插件缺失。
 * @constraint 必须 enforce: 'pre'，否则 vite:oxc 先跑，还是同样的错。
 * @constraint 不要用 id.includes('?import') 判断：Vite 8 在进入 transform 钩子前
 * 已经把 query 剥掉了，实际 id 是裸的绝对路径。按 query 判断会让插件静默不生效，
 * 而且没有任何报错 —— 我第一次就是这么写的，排查花了一轮。
 * @constraint 排除 node_modules 与 publicDir 下的 json：前者是依赖自带的
 * .json（Vite 对它们有自己的处理），后者是浏览器直接取的静态文件。
 * @constraint 上游全部是 default import（全仓 6 处，无 named import），
 * 所以只导出 default，不生成具名导出。
 */
export const jsonImport = () => ({
    name: 'sailfish:json-import',
    enforce: 'pre',

    transform (code, id) {
        const clean = id.split('?')[0];
        if (!clean.endsWith('.json')) {
            return null;
        }
        if (clean.includes('/node_modules/') || clean.includes('/static/')) {
            return null;
        }
        // @why JSON.parse 而不是直接内联：内联会让大文件（generated-translations.json
        // 有 1.3MB）被 oxc 再解析一遍，dev 冷启动明显变慢。
        return {
            code: `export default JSON.parse(${JSON.stringify(code)});`,
            map: null
        };
    }
});
