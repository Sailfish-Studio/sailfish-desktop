import {readFileSync} from 'node:fs';

/**
 * CJS → ESM 互操作补齐（精确白名单）。
 *
 * @why 上游混用模块格式：调用方写 ESM import，被调方用 module.exports。
 * webpack 4 有 interop 兜底，浏览器原生 ESM 没有 —— 症状是
 * "does not provide an export named 'X'"。
 * @constraint 用精确白名单而不是静态扫描 module.exports 对象：
 * 扫描会把 arguments/do/if 等保留字和局部 const 当成导出，生成
 * `export const {arguments, do, ...}` 直接语法错误。dev 下 Vite 容忍，
 * 生产构建 Rolldown 严格校验才炸 —— 排查成本极高。白名单只覆盖真实需要的 4 个文件。
 */

// @why 用仓内相对片段匹配，不写死 monorepo 的 /apps/editor、/packages/vm 前缀：
// 拆成独立仓后 editor 自己的源码在 <仓根>/src/，vm 等依赖在 node_modules/@sailfish/*/src/，
// 绝对路径前缀两种布局下都不同，只有相对片段稳定。
const TARGETS = new Map([
    ['/src/lib/brand.js', {
        named: ['APP_NAME', 'APP_SHORT_NAME', 'APP_ID', 'APP_WEBSITE']
    }],
    ['/src/extension-support/argument-type.js', {}],
    ['/src/extension-support/block-type.js', {}],
    ['/src/generated/microbit-hex-url.cjs', {assetRequire: true}]
]);

const VIRTUAL_PREFIX = 'sf-cjs:';

const specFor = file => {
    for (const [suffix, config] of TARGETS) {
        if (file.endsWith(suffix)) {
            return config;
        }
    }
    return null;
};

const normalize = id => {
    const raw = id.split('?')[0];
    if (raw.startsWith(VIRTUAL_PREFIX)) {
        return Buffer.from(raw.slice(VIRTUAL_PREFIX.length).replace(/\.js$/, ''), 'base64url').toString();
    }
    return raw.startsWith('/@fs/') ? raw.slice('/@fs'.length) : raw;
};

const emit = (spec, code) => {
    const named = spec.named?.length
        ? `export const {${spec.named.join(', ')}} = __cjs;\n`
        : '';
    return `const module = {exports: {}};\n` +
        `const exports = module.exports;\n` +
        `${code}\n` +
        `const __cjs = module.exports;\n` +
        named +
        `export default __cjs;\n`;
};

export const cjsNamedExports = () => ({
    name: 'sailfish:cjs-named-exports',
    enforce: 'pre',

    // @why .cjs 文件必须重定向到 .js 虚拟 id：Rolldown 按后缀决定模块类型，
    // .cjs 走 CJS 解析器，塞 import/export 会报 "Cannot use import statement outside a module"。
    resolveId (source, importer) {
        if (!importer || !source.includes('microbit-hex-url')) {
            return null;
        }
        const base = importer.startsWith('/@fs/') ? importer.slice('/@fs'.length) : importer;
        const file = `${base.slice(0, base.lastIndexOf('/'))}/${source.replace(/^\.\//, '')}`;
        const normalized = file.split('/').reduce((acc, part) => {
            if (part === '..') acc.pop();
            else if (part !== '.' && part) acc.push(part);
            return acc;
        }, []).join('/');
        const absolute = `/${normalized}`;
        if (!specFor(absolute)) {
            return null;
        }
        return `${VIRTUAL_PREFIX}${Buffer.from(absolute).toString('base64url')}.js`;
    },

    load (id) {
        const file = normalize(id);
        const spec = specFor(file);
        if (!spec) {
            return null;
        }
        let code;
        try {
            code = readFileSync(file, 'utf8');
        } catch {
            return null;
        }

        if (spec.assetRequire) {
            // @why 上游靠 webpack loader 把 .hex 转成 URL，Vite 用 ?url 等价。
            // @constraint 必须用绝对路径：虚拟 id 不在真实目录里，相对路径会
            // 从虚拟 id 的位置解析，报 UNRESOLVED_IMPORT。
            const req = code.match(/require\((['"])([^'"]+)\1\)/);
            if (req) {
                const abs = `${file.slice(0, file.lastIndexOf('/'))}/${req[2]}`;
                const normalized = abs.split('/').reduce((acc, part) => {
                    if (part === '..') acc.pop();
                    else if (part !== '.' && part) acc.push(part);
                    return acc;
                }, []).join('/');
                code = `import __assetUrl from ${JSON.stringify(`/${normalized}?url`)};\n` +
                    `module.exports = __assetUrl;\n`;
            }
        }
        return {code: emit(spec, code), map: null};
    }
});
