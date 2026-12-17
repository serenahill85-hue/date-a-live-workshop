// 普通版的更新、换卡与显示检查。
import { esc } from '../lib/dom.js';

const GUIDE_SHOTS = [
  {
    "title": "① 开场建档",
    "desc": "新聊天的第 0 楼可选「自定义开局」或「经典开局」，也能读取存档。",
    "url": "/art/guide/v19-opening-606d6a6396.jpg"
  },
  {
    "title": "② 剧情推进",
    "desc": "点悬浮球，打开「剧情推进 → 完整路线图」。单击作品看简介，双击进入该作品的路线图。",
    "url": "/art/guide/v19-story-107579ae37.jpg"
  },
  {
    "title": "③ 四糸乃相册",
    "desc": "在小手机的「相册」里选冰芽川四糸乃。未解锁的图可以点「收集线索」查看条件。",
    "url": "/art/guide/v19-album-514ad4ef90.jpg"
  }
];

export function renderGuide(root) {
  root.innerHTML = `
    <div class="ws-container ws-narrow" style="padding-top:18px;padding-bottom:36px">
      <section class="ws-panel" style="margin-bottom:18px">
        <div class="ws-panel-head" style="margin-bottom:10px">
          <div>
            <h1 style="margin:0;font-size:21px">约会大作战 P-v1.9.3 · 更新与换卡指南</h1>
            <p class="ws-muted" style="margin:4px 0 0;font-size:13.5px">本次修复同楼继续生成丢变量、先删后建丢人物、工坊热更与回退卡住、局部显示正则长文卡顿及赤黑未挂载误触剧透等问题，全面放宽游玩自由度并打通跨面板日程同步。相册收录 7 位角色共 225 张插画（含四糸乃 30 张）。</p>
          </div>
        </div>

        <h2 style="font-size:16px;margin:14px 0 10px">一、在旧卡里更新</h2>
        <p>先导出一份聊天记录作备份，再打开卡内「创意工坊 → 已导入」检查更新。旧版入口看到「工坊入口更新（第 1/2 步）」时，先点更新入口，脚本重载后继续点「完成第 2/2 步主卡更新」（若未自动刷新可手动刷新酒馆页面再进工坊）；确认工坊顶部显示已同步至 v1.9.3 即可，随时支持一键回退至热更前快照。</p>
        <p>新回复若包含重复建档或局部异常，卡片会只跳过无效单条并保留其余有效变量变化，展开楼层「变量更新」即可查看真实保存结果。同楼点酒馆原生「继续生成」会自动合并前段已结算的物品、约定与好感，不再冲掉前段进度或手动改过的变量。</p>
        <p>旧卡和绑定世界书的名字可能仍带原版本号。热更新默认保留本局 5 槽、当前章节开关与你改过的官方条目正文；若希望全量对齐官方新版世界书，可在更新前勾选「覆盖手改过的官方条目，强制同步最新世界书」（原手改内容会自动存为停用的 <code>[手改留档]</code> 备份，自建撞号条目自动顺延编号保留）。</p>
        <p>直接导入新卡时，PNG 与 JSON 二选一。导入同名的 259 条世界书，启用 16 条局部正则和 4 个角色脚本。已经导入内嵌书的玩家不用再挂第二份独立书。</p>
        <h2 style="font-size:16px;margin:14px 0 10px">开场与面板示例</h2>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:12px">
          ${GUIDE_SHOTS.map(
            item => `
            <figure style="margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface-2,rgba(0,0,0,0.03))">
              <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(item.url)}" alt="${esc(item.title)}" loading="lazy" style="display:block;width:100%;aspect-ratio:16/11;object-fit:contain;background:#121622"></a>
              <figcaption style="padding:9px 11px">
                <strong style="display:block;font-size:13.5px;margin-bottom:3px">${esc(item.title)}</strong>
                <span class="ws-muted" style="font-size:12.5px;line-height:1.5">${esc(item.desc)}</span>
              </figcaption>
            </figure>`,
          ).join('')}
        </div>
      </section>

      <section class="ws-panel" style="margin-bottom:18px">
        <h2 style="font-size:16px;margin:0 0 10px">二、换卡时怎么保留旧资料</h2>
        <ol style="margin:0;padding-left:20px;line-height:1.75;font-size:13.8px">
          <li style="margin-bottom:8px">
            <strong>迁聊天记录 + 变量 + 小手机短信（只需 1 个 <code>.jsonl</code> 文件）</strong><br>
            在旧版角色卡打开酒馆左下角菜单点「导出聊天 (<code>.jsonl</code>)」，切换到新版角色卡后点「导入聊天」。打开导入的聊天，核对末楼的角色状态、小手机短信和动态。确认资料齐全前请保留旧卡与备份。
          </li>
          <li style="margin-bottom:8px">
            <strong>复用开局建档资料与创意工坊扩展</strong><br>
            想用老设定新开一局时，直接在 0 楼封面点「读取存档」即可载入「上次开局」或已存槽位；若旧档导入过工坊原创精灵或多角色世界书，打开工坊顶部「已导入」即可查看或一键补齐。
          </li>
          <li>
            <strong>跨设备 / 换浏览器：一键带走自裁头像与相册解锁进度</strong><br>
            同一台设备同一个浏览器换新卡时，本机自裁头像与 CG 相册解锁记录会自动保留；如果要<strong>换电脑、换手机或清理浏览器缓存</strong>，打开卡内「小手机 → 设置 → 迁移与本地个性化备份」，点「导出个性化备份（头像+相册）」生成 JSON，到新设备点「导入个性化备份」即可完整还原。
          </li>
        </ol>
      </section>

      <section class="ws-panel">
        <h2 style="font-size:16px;margin:0 0 10px">三、30 秒常见异常排障</h2>
        <div style="display:grid;gap:10px;font-size:13.5px;line-height:1.7">
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>1. 导入后 0 楼只有纯文字，没有封面和生命树？</strong><br>
            请确认 SillyTavern 已安装并启用 <strong>Tavern Helper（酒馆助手）</strong> 与 <strong>Regex</strong> 扩展，且在正则面板勾选了「允许局部正则」，然后点消息刷新或重开一段新对话。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>2. 首楼提示词冲到 15 万+ Token，或者后续每轮上下文偏高？</strong><br>
            ① 确认已安装并启用 <strong>ST-Prompt-Template（EJS 模板）</strong>——未启用时，带 <code>@@if</code> 条件门控的战斗能力档与未激活支线无法被过滤，会整包灌进首楼；<br>
            ② 不要在世界书面板手动把多卷 <code>[剧情]</code> 全改成蓝灯常亮（正常同时常亮仅 1～2 条）；<br>
            ③ 进卡后可随时打开「小手机 → 设置 → 关于与排障」，面板会自动体检 EJS、局部正则与常亮章节数。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>3. 自己改过世界书条目，点工坊热更会被覆盖吗？还原旧世界书后还能再热更吗？</strong><br>
            ① 工坊默认保留你改过正文或触发词的官方条目（新版另存至 <code>约战创意工坊·备份（勿删）</code> 中的 <code>[ota-official-new]</code>）；若想全量用官方新版覆盖，勾选「覆盖手改过的官方条目，强制同步最新世界书」即可（旧手改会自动在原世界书存为停用的 <code>[手改留档]</code>）；<br>
            ② 如果你在酒馆里手动换回了旧版世界书，打开工坊顶部「已导入」点「校验 / 重新同步」，即可重新拉取并补齐官方热更。
          </div>
        </div>
      </section>
    </div>`;
}
