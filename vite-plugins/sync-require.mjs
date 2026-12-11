import path from 'node:path';

/**
 * ESM 源码里残留的同步 require 转静态 import。
 *
 * @why editor/src 有几处 `const x = require('./y')` 出现在函数内部，是上游为了
 * 懒加载故意写的（app-state-hoc 的注释明确说"避免不支持的浏览器加载不需要的代码"）。
 * Vite 只静态分析 import，浏览器里 require 未定义，报 "require is not defined"。
 * @constraint 只对「确定安全」的少数文件做转换，不做通用 CJS 转译：
 * 通用方案需要模拟 require 的缓存/解析语义，代价远大于这几处特例。
 * @constraint 转换成顶部静态 import 会破坏上游的懒加载意图（不支持的浏览器
 * 也会加载那些模块）。这是 dev 模式的兼容层，发布仍走 webpack，不改变产物。
 */

const TARGETS = new Map([
    // app-state-hoc 的两个 require 都是同步取模块对象，直接静态导入即可
    ['app-state-hoc.jsx', [
        ['require(\'../reducers/gui\')', '__sfGuiRedux'],
        ['require(\'./tw-scratch-paint\')', '__sfPaint']
    ]]
]);

// @why addon-entries.js 是 pull.js 代码生成器的产物，其中 4 个 addon 标了
// lazy-require，生成的是 `() => require('./x')`。浏览器没有 require，
// addon 一加载就报错。改成 `() => import('./x').then(m => m.default ?? m)`
// 保持「返回模块内容」的语义，且 Vite 能静态分析 import。
const LAZY_REQUIRE_RE = /\(\) => require\((['"])([^'"]+)\1\)/g;

export const syncRequire = () => ({
    name: 'sailfish:sync-require',
    enforce: 'pre',

    transform (code, id) {
        const clean = id.split('?')[0];
        const name = path.basename(clean);

        // @constraint 生成文件用路径判断而不是文件名白名单：addon-entries.js
        // 会随 addon 增减重新生成，但路径固定不变。
        if (clean.endsWith('/addons/generated/addon-entries.js')) {
            const out = code.replace(LAZY_REQUIRE_RE, (_, quote, spec) =>
                `() => import(${quote}${spec}${quote}).then(m => m.default ?? m)`);
            return out === code ? null : {code: out, map: null};
        }

        const rules = TARGETS.get(name);
        if (!rules) {
            return null;
        }

        let out = code;
        const imports = [];
        for (const [expr, ident] of rules) {
            if (!out.includes(expr)) {
                continue;
            }
            const spec = expr.match(/require\(['"]([^'"]+)['"]\)/)?.[1];
            if (!spec) {
                continue;
            }
            imports.push(`import * as ${ident} from ${JSON.stringify(spec)};`);
            out = out.split(expr).join(ident);
        }
        if (imports.length === 0) {
            return null;
        }
        // @why 插在最前面：这些 import 会被提升，位置不影响语义，
        // 但必须在所有语句之前才能通过 ESM 语法检查。
        return {code: `${imports.join('\n')}\n${out}`, map: null};
    }
});
