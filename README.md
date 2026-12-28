# 约会大作战 · 创意工坊 (Date A Live Workshop)

《约会大作战》SillyTavern 角色卡极简创意工坊全栈站点、卡内桥接入口脚本与【约战·开场建档】联动工程。

## 许可范围

本项目的原创源代码采用 [MIT 许可证](LICENSE)。

图片、插画、立绘、截图、音频、字体、角色设定、剧情文本等非代码素材均不在 MIT 授权范围内，包括嵌入源文件的素材。第三方代码和素材适用各自的许可或权利声明。

The [MIT License](LICENSE) applies only to original source code in this project. Non-code assets, including those embedded in source files, are excluded. Third-party materials remain subject to their respective terms.

## 目录结构

- `site/`：创意工坊全栈应用（Node 24 原生 `node:sqlite` + 零依赖极简前端 + 卡内 Shadow DOM 桥接入口）
  - `shared/` 定义 14 类部件及 AI 生成协议。除角色、开局、头像、插画、世界书、正则和脚本外，还支持立绘、场景、音频、手机预设、表情、主题和奇遇。
  - `server/` 提供免登录浏览与下载、创作者通行码、Discord OAuth2 PKCE 与确认码登录、图片和音频存储、上传配额与站长后台。
  - `web/`：Linear / Apple Notes 风格极简界面（深浅色切换、`375px` 移动端与 TauriTavern 兼容）
  - `entry/` 包含卡内入口和打包器，负责本地试装、导入与暂停、分层还原和主卡热更新。
- `opening/`：【约战·开场建档】双排呼吸封面、无限容量工坊角色库、卡巴拉生命树右下翼节点与跨聊天存档抽屉
- `tools/`：底卡资产提取、开场页编译、排他合卡与隐私红线扫描脚本
- `docs/adr/` 与 `CONTEXT.md`：领域词汇表与架构决策记录

## 本地运行与测试

```bash
# 1. 启动本地预览环境（含演示作品库）
cd site
npm run seed
DEV_LOGIN=1 npm start

# 2. 在 site 目录执行自动化测试与全仓隐私检查
npm test
node ../tools/verify-privacy.mjs
```
