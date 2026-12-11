import {defineConfig} from 'vite';
import {webpackInlineLoaderCompat} from './vite-plugins/webpack-loader-compat.mjs';
import {cssModulesCompat} from './vite-plugins/css-modules-compat.mjs';
import {cjsNamedExports} from './vite-plugins/cjs-named-exports.mjs';
import {jsonImport} from './vite-plugins/json-import.mjs';
import {umdDefaultExport} from './vite-plugins/umd-default-export.mjs';
import {syncRequire} from './vite-plugins/sync-require.mjs';
import path from 'node:path';

// @why desktop 的 renderer 是给 Electron 加载的浏览器 bundle，入口由 build 脚本
// 通过 BUILD_TARGET 指定（gui / addons），复用 editor 已验证的整套兼容插件。
const target = process.env.BUILD_TARGET || 'gui';
const entry = target === 'addons'
    ? 'src-renderer-webpack/editor/addons/index.jsx'
    : 'src-renderer-webpack/editor/gui/index.jsx';
const outDir = target === 'addons'
    ? 'dist-renderer-webpack/editor/addons'
    : 'dist-renderer-webpack/editor/gui';

export default defineConfig({
    esbuild: {jsx: 'transform'},
    plugins: [
        webpackInlineLoaderCompat(), cssModulesCompat(), cjsNamedExports(),
        jsonImport(), umdDefaultExport(), syncRequire()
    ],
    define: {'process.env.ROOT': '""'},
    resolve: {
        extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
        // @why Vite/Rolldown 不认 webpack 的 `$` 精确匹配语法，必须用正则；
        // 子路径 @sailfish/editor/src/... 不走 alias，直接解析 node_modules 源码。
        // @why 下列 alias 与 editor 的 Vite 配置保持一致：desktop 直接打包 editor 源码，
        // 需要同样的 polyfill 替换（events/react-virtualized/ify-loader），否则 Rolldown
        // 会在 Class extends 和 flow 类型导入处报错。
        alias: [
            {find: /^@sailfish\/editor$/, replacement: path.resolve(__dirname, 'node_modules/@sailfish/editor/src/index.js')},
            {find: /^@sailfish\/fonts$/, replacement: path.resolve(__dirname, 'node_modules/@sailfish/editor/src/lib/tw-scratch-render-fonts')},
            {find: 'text-encoding', replacement: path.resolve(__dirname, 'node_modules/@sailfish/editor/src/lib/tw-text-encoder')},
            {find: '!ify-loader!linebreak', replacement: 'linebreak'},
            {find: '!ify-loader!grapheme-breaker', replacement: 'grapheme-breaker'},
            {find: /^events$/, replacement: path.resolve(__dirname, 'node_modules/events/events.js')},
            {find: 'react-virtualized', replacement: path.resolve(__dirname, 'node_modules/react-virtualized/dist/commonjs/index.js')}
        ]
    },
    build: {
        outDir,
        emptyOutDir: true,
        lib: {
            entry,
            formats: ['iife'],
            name: `Desktop${target}`,
            fileName: () => 'index.js'
        }
    }
});
