import postcss from 'postcss';
import postcssImport from 'postcss-import';
import postcssSimpleVars from 'postcss-simple-vars';
import autoprefixer from 'autoprefixer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const VIRTUAL_PREFIX = 'sfcss:';

/**
 * 把 .css 当成 CSS Modules 处理，对齐 webpack 的 css-loader 配置。
 *
 * @why 上游 171 处写的是 `import styles from './x.css'` 然后 `styles.foo`，
 * webpack 侧配的是 `css-loader { modules: true, camelCase: true,
 * localIdentName: '[name]_[local]_[hash:base64:5]' }`，所以拿到的不是 CSS 文本
 * 而是类名映射表。Vite 只对 `*.module.css` 启用 CSS Modules，普通 `.css` 走
 * 全局注入且不导出 default，直接迁移会在浏览器报
 * "does not provide an export named 'default'"。
 * @constraint 不能靠改文件名（171 处）解决：那会同时破坏 webpack 4 构建链，
 * 而且 CSS Modules 的语义本来就该由配置决定而不是文件名。
 * @constraint localIdentName 必须跟 webpack 一致，否则 `styles.xxx` 拿到的
 * hash 与 webpack 产物不同 —— 虽然 dev 下不影响功能，但会让两边截图对不上，
 * 排查样式问题时极具误导性。
 * @constraint postcss 链必须保留：112 个 css 用 `@import`，23 个用 `$var`
 *（postcss-simple-vars）。丢掉任一个都会让样式大面积失效，且没有报错。
 */

// @why 复刻 webpack 的 `[hash:base64:5]`：css-loader 用的是文件内容 + 路径的
// hash，这里用相对路径 + 内容，保证同一文件在两边得到稳定且不同的标识。
const makeHash = (filename, css) => crypto
    .createHash('md5')
    .update(`${filename}\n${css}`)
    .digest('base64')
    .replace(/[+/]/g, '')
    .slice(0, 5);

const processor = postcss([
    postcssImport(),
    postcssSimpleVars(),
    autoprefixer()
]);

export const cssModulesCompat = () => ({
    name: 'sailfish:css-modules-compat',
    enforce: 'pre',

    // @why 必须先把 .css 换成虚拟 id：Vite 的 vite:css 插件按扩展名认领 CSS，
    // 认领后会对内容跑自己的 postcss 管线。我们的 transform 返回的是 JS，
    // vite:css 拿到后仍按 CSS 解析，报 "Unknown word const" ——
    // 症状是 500 且报错指向 css 文件第 1 行，完全看不出是插件顺序问题。
    // @constraint 虚拟 id 必须以 .js 结尾且 query 里不能出现 .css：
    // Rolldown 的依赖扫描器会按后缀判定模块类型（与 webpack-loader-compat 同理）。
    resolveId (source, importer) {
        if (!source.endsWith('.css') || !importer) {
            return null;
        }
        if (source.includes('?')) {
            return null;
        }
        // @why 不能排除 node_modules：上游有 `import tabStyles from
        // 'react-tabs/style/react-tabs.css'`，那个文件必须同样走 CSS Modules，
        // 否则 gui.jsx 里的 tabStyles.xxx 全是 undefined，标签页样式全丢。
        // @constraint 用 require.resolve 而不是 path.resolve：裸模块名（react-tabs/...）
        // 相对 importer 解析不到，必须走 Node 的模块解析。
        let resolved;
        try {
            resolved = source.startsWith('.')
                ? path.resolve(path.dirname(importer), source)
                : require.resolve(source, {paths: [path.dirname(importer)]});
        } catch {
            // 解析不到就交回 Vite，让它报标准的「找不到模块」
            return null;
        }
        return `${VIRTUAL_PREFIX}${Buffer.from(resolved).toString('base64url')}.js`;
    },

    async load (id) {
        if (!id.startsWith(VIRTUAL_PREFIX)) {
            return null;
        }
        const file = Buffer.from(
            id.slice(VIRTUAL_PREFIX.length).replace(/\.js$/, ''),
            'base64url'
        ).toString();

        let code;
        try {
            code = await fs.promises.readFile(file, 'utf8');
        } catch {
            // @why 读不到就返回 null 交给 Vite 报「文件不存在」，不要自己抛：
            // 这里的 id 已经是虚拟的，抛错信息里带虚拟 id 对排查毫无帮助。
            return null;
        }

        const result = await processor.process(code, {from: file});
        const css = result.css;

        const name = path.basename(file, '.css');
        const hash = makeHash(file, css);

        // @constraint 不能用「选择器上下文」正则提取：那条正则要求选择器前面
        // 有 `{` 或 `}`，文件第一条规则（如 gui.css 的 .page-wrapper）没有前置
        // 大括号，会被整条跳过 —— 后果是 `styles.pageWrapper` 为 undefined，
        // className 失效，flex 布局全塌，积木区高度变 0（页面看起来白屏但
        // DOM 完整）。改用全局扫描类名 + 全局替换，简单且覆盖文件首条规则。
        const classNames = new Set();
        const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
        const CLASS_RE = /\.(-?[a-zA-Z_][\w-]*)/g;
        let c;
        while ((c = CLASS_RE.exec(stripped)) !== null) {
            classNames.add(c[1]);
        }

        const mapping = {};
        for (const cls of classNames) {
            const scoped = `${name}_${cls}_${hash}`;
            // @constraint camelCase: true —— 上游 css-loader 开了这个选项，
            // 所以 `styles.someClass` 和 `styles['some-class']` 都能取到同一个值。
            mapping[cls] = scoped;
            const camel = cls.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            if (camel !== cls) {
                mapping[camel] = scoped;
            }
        }

        // @why 全局替换所有 `.classname`：值里出现 `.foo` 的只有 url() 路径和
        // content 字符串，本项目 171 个 css 里没有这种写法。用「只替换选择器」
        // 的正则会漏掉文件第一条规则（见上），代价远大于这里的理论风险。
        const rewritten = stripped.replace(/\.(-?[a-zA-Z_][\w-]*)/g, (all, cls) =>
            (mapping[cls] ? `.${mapping[cls]}` : all));

        const js = `const __css = ${JSON.stringify(rewritten)};\n` +
            `const __map = ${JSON.stringify(mapping)};\n` +
            `if (typeof document !== 'undefined') {\n` +
            `  const el = document.createElement('style');\n` +
            `  el.setAttribute('data-sailfish-css', ${JSON.stringify(name)});\n` +
            `  el.textContent = __css;\n` +
            `  document.head.appendChild(el);\n` +
            `}\n` +
            `export default __map;\n`;

        return {code: js, map: null};
    }
});
