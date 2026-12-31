# 约会大作战 · 创意工坊 (Date A Live Workshop)

《约会大作战》SillyTavern 角色卡极简创意工坊全栈站点、卡内桥接入口脚本与【约战·开场建档】联动工程。

从开场封面「创意工坊」、酒馆底栏、魔杖「约战终端」或小手机设置进入。在线更新在封面「更多」里，另三个入口也保留。悬浮球只提供剧情推进、地图、小手机和 Gal 剧场。

玩家确认安装后，优先用酒馆原生接口按字段合并世界书，保留未改条目的扩展字段和原书镜像。文件夹里的脚本留在原位。暂停时按部件身份保存本地设置。若刚更新或回退过角色脚本，请保存未提交的输入并刷新酒馆，再改工坊脚本。

## 许可范围

本项目的原创源代码采用 [MIT 许可证](LICENSE)。

图片、插画、立绘、截图、音频、字体、角色设定、剧情文本等非代码素材均不在 MIT 授权范围内，包括嵌入源文件的素材。第三方代码和素材适用各自的许可或权利声明。

The [MIT License](LICENSE) applies only to original source code in this project. Non-code assets, including those embedded in source files, are excluded. Third-party materials remain subject to their respective terms.

## 目录结构

- `site/`：创意工坊全栈应用（Node 24 原生 `node:sqlite` + 零依赖极简前端 + 卡内 Shadow DOM 桥接入口）
  - `shared/` 定义 14 类部件及 AI 生成协议。除角色、开局、头像、插画、世界书、正则和脚本外，还支持立绘、场景、音频、手机预设、表情、主题和奇遇。
  - `server/` 提供免登录浏览与下载、创作者通行码、Discord OAuth2 PKCE 与确认码登录、图片和音频存储、上传配额与站长后台。
  - `web/`：Linear / Apple Notes 风格极简界面（深浅色切换、`375px` 移动端与 TauriTavern 兼容）
  - `entry/` 包含卡内入口和打包器，负责本地试装、导入与暂停、分层还原和跨版迁移。主卡「在线更新」由独立脚本负责。
- `opening/` 包含主卡同步来的页面、样式、运行模块和工坊桥接。请在主卡仓修改开场源码。
- `tools/` 负责单向同步、生成本地预览和扫描隐私风险。
- [整卡架构与脚本运行机制](整卡架构与脚本运行机制.md) 说明两仓如何协作。[领域词汇表](CONTEXT.md) 解释作品、部件和本局名额。

## 独立测试与预览

工坊仓自带同步件。使用 Node.js 24 即可测试，无需主卡仓或旧版整卡文件。以下命令从本仓根目录开始，隐私扫描会读取 Git 文件列表。

```bash
cd site
npm test
node ../tools/verify-privacy.mjs
```

测试会在临时目录生成预览并在结束后清理。独立检查已有构建时，可在 `site/` 执行 `npm run build:entry -- --check` 和 `npm run build:opening -- --check`。核验只读取文件，发现与当前环境配置或源码不一致时会失败。

双仓并排时，运行 `node tools/build-opening.mjs` 后可直接打开 `preview/opening-preview.html` 或 `site/web/opening-preview.html`。本地文件预览从 `site/web/art/` 读头像和预览图，从相邻的主卡仓读海报、原画。测试作品在线联动需要本地服务。

启动联动预览时，在 `site/` 将环境变量 `HOST` 设为 `localhost`，运行 `npm run build:opening` 和 `npm start`，然后打开 [本地开场页](http://localhost:8790/opening-preview.html)。如果自定义了 `PUBLIC_ORIGIN`，请在构建预览和启动服务时使用同一地址。

## 从主卡更新

把 `date-a-live-card-dev` 和本仓放在同一目录下，或设置 `CARD_DEV_ROOT` 指向已安装构建依赖的主卡仓。在工坊根目录执行以下命令。

```bash
node tools/sync-from-card-dev.mjs
node tools/sync-from-card-dev.mjs --check
```

第一条从主卡更新开场、媒体配置、共享目录、写锁、返回键、手机预设公开字段和预览图。第二条只报告差异。同步只会移除已被同名新图取代、且内容与文件名指纹一致的旧紧凑头像。

媒体域名在主卡的 `src/media/origins.json` 维护。工坊的 [media-origins.js](site/shared/media-origins.js) 由同步工具生成，主页和开场预览的图片、音频来源都由此派生。[网页插画目录](site/shared/cg-catalog.js)独立加载，卡内脚本只打包实际引用的模块。

整卡构建与双仓总检查在主卡仓执行，检查命令为 `node tools/verify.mjs`。旧版提取与合卡工具已[归档](docs/archive/v1.6/README.md)。
