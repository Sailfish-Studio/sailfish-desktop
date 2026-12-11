import fs from 'node:fs';

/**
 * UMD 模块的 default 导出补齐。
 *
 * @why @sailfish/i18n 的 246 个 locale-data 文件是 react-intl 发布的 UMD 包，
 * 形如 `!function(e,a){ "object"==typeof exports ? module.exports=a() : ... }(this, fn)`。
 * Vite 8 不预打包 workspace 内的 linked 包，直接把源码当 ESM 发给浏览器，
 * 而这段代码在浏览器里走的是全局变量分支（`e.ReactIntlLocaleData.af = ...`），
 * 没有任何 export 语句，于是浏览器报 "does not provide an export named 'default'"。
 * webpack 4 有 interop 兜底所以一直没暴露。
 * @constraint 只补 default，不动原代码：这些文件是上游产物，改内容会被下次同步覆盖。
 * @constraint 判据用「有 module.exports 分支 + 无 export 语句」，不要写死路径，
 * 这样第三方 UMD（如 addons 里的 chart.min.js）也能一起覆盖。
 */
const UMD_RE = /["']object["']\s*==\s*typeof\s+exports/;
const HAS_EXPORT_RE = /^\s*(?:export\s|export\{|export\s*\{)/m;

export const umdDefaultExport = () => ({
    name: 'sailfish:umd-default-export',
    enforce: 'pre',

    transform (code, id) {
        const file = id.split('?')[0];
        if (!file.endsWith('.js') || file.includes('/node_modules/')) {
            return null;
        }
        if (!UMD_RE.test(code) || HAS_EXPORT_RE.test(code)) {
            return null;
        }
        // @why 包一层而不是直接追加 export：UMD 顶层的 this 在 ESM 里是 undefined，
        // 直接追加会让它的全局分支拿到 undefined 而抛错。包成函数再调用，
        // this 由调用方决定（用 call(globalThis) 保持原语义）。
        // @constraint UMD 的签名是 `(e, a)` —— 第一个是全局对象，第二个是工厂函数。
        // 只传一个参数会让工厂函数变成 undefined，症状是 "a is not a function"。
        // 这里的做法是：不重写调用，而是给模块补一个 module/exports 环境，
        // 让 UMD 自己走 module.exports 分支。
        return {
            code: `const __umdModule = {exports: {}};\n` +
                `const __umdExports = __umdModule.exports;\n` +
                `(function (module, exports) {\n${code}\n})(__umdModule, __umdExports);\n` +
                `export default __umdModule.exports;\n`,
            map: null
        };
    }
});
